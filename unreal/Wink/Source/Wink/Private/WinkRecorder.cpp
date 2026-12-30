#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "Rendering/DrawElements.h"
#include "RenderGraphUtils.h"
#include "RenderingThread.h"
#include "RHICommandList.h"
#include <atomic>

// Slate executes this pass after the game UI and before Wink draws its controls.
// Only immutable bounds and a pixel array cross threads. No widget is dereferenced there.
struct SWinkDock::FVideoFrame final : ICustomSlateElement, TSharedFromThis<FVideoFrame, ESPMode::ThreadSafe>
{
    SWindow* Owner = nullptr;
    FIntPoint Extent;
    FIntRect Rect;
    TArray<FColor> Pixels;
    double Requested = FPlatformTime::Seconds();
    int32 Elapsed = 0;
    bool Queued = false;
    std::atomic<bool> Claimed{false}, Done{false};

    void Draw_RenderThread(FRDGBuilder& Graph, const FDrawPassInputs& Inputs) override
    {
        if (Claimed.exchange(true)) return;
        auto* Texture = Inputs.OutputTexture;
        if (!Texture || Texture->Desc.Extent != Extent || Inputs.bOutputIsHDRDisplay)
        {
            Done.store(true, std::memory_order_release);
            return;
        }
        AddReadbackTexturePass(Graph, RDG_EVENT_NAME("WinkVideoFrame"), Texture,
            [Data=AsShared(),Texture](FRHICommandListImmediate& Commands)
        {
            const int32 Count = Data->Rect.Width() * Data->Rect.Height();
            if (FRHITexture* Target = Texture->GetRHI())
            {
                Data->Pixels.SetNumZeroed(Count);
                Commands.ReadSurfaceData(Target, Data->Rect, Data->Pixels, FReadSurfaceDataFlags());
            }
            if (Data->Pixels.Num() != Count || !Data->Pixels.ContainsByPredicate(
                [](const FColor& Pixel) { return Pixel != FColor::Transparent; }))
                Data->Pixels.Reset();
            Data->Done.store(true, std::memory_order_release);
        });
    }
};

int32 SWinkDock::OnPaint(const FPaintArgs& Args, const FGeometry& Geo, const FSlateRect& Cull,
    FSlateWindowElementList& Out, int32 Layer, const FWidgetStyle& Style, bool Enabled) const
{
    if (VideoFrame && !VideoFrame->Queued)
    {
        VideoFrame->Queued = true;
        // A tab switch, resize or clip may have occurred since the viewport draw.
        const FVector2D DockMin = Geo.GetAbsolutePosition();
        const FVector2D DockMax = DockMin + FVector2D(Geo.GetDrawSize());
        const FIntRect& Rect = VideoFrame->Rect;
        if (!IsVolatile() || Geo.HasRenderTransform() || Out.GetPaintWindow() != VideoFrame->Owner || Out.GetRenderWindow() != VideoFrame->Owner ||
            Rect.Min.X < DockMin.X || Rect.Min.Y < DockMin.Y || Rect.Max.X > DockMax.X || Rect.Max.Y > DockMax.Y ||
            Rect.Min.X < Cull.Left || Rect.Min.Y < Cull.Top || Rect.Max.X > Cull.Right || Rect.Max.Y > Cull.Bottom)
            VideoFrame->Done.store(true, std::memory_order_release);
        else
            FSlateDrawElement::MakeCustom(Out, Layer++, VideoFrame);
    }
    return SCompoundWidget::OnPaint(Args, Geo, Cull, Out, Layer, Style, Enabled);
}

void SWinkDock::RetireVideoFrame()
{
    if (!VideoFrame) return;
    VideoFrame->Claimed.store(true);
    // Slate batches keep a raw drawer pointer until their render commands have run.
    ENQUEUE_RENDER_COMMAND(ReleaseWinkVideoFrame)(
        [Keep=MoveTemp(VideoFrame)](FRHICommandListImmediate&) mutable { Keep.Reset(); });
    Invalidate(EInvalidateWidgetReason::Paint);
}

bool SWinkDock::CanRecord() const
{
    return Is(Mode::Bar) && bPaired && !bSubmitting && !bVideo && !MediaKind && !Picture && !Draft->Points &&
        Session.Available && Session.Media && Session.VideoBegin && Session.VideoFrame && Session.VideoFinish &&
        Session.VideoCancel && Session.VideoPoll && Session.VideoAvailable && Session.VideoAvailable();
}

FText SWinkDock::RecordingLabel(bool Video) const
{
    if (Video ? bEncoding : bVoiceSaving) return FText::FromString(TEXT("Saving recording…"));
    const int32 Seconds = Video ? VideoElapsed/1000 : VoiceElapsed();
    return FText::FromString(FString::Printf(TEXT("Stop recording, %d %s elapsed, maximum %d seconds"),
        Seconds, Seconds==1 ? TEXT("second") : TEXT("seconds"), Video ? 45 : 60));
}

FReply SWinkDock::ChooseZone(bool Video)
{
    if (Video ? !CanRecord() : (!Draft->CanCapture() || bSubmitting || MediaKind))
        return FReply::Handled();
    bZoneVideo = Video;
    bZoneAudio = false;
    bZoneTooSmall = false;
    Draft->Area = {};
    Change(Mode::Choosing);
    FSlateApplication::Get().SetKeyboardFocus(SharedThis(this),EFocusCause::SetDirectly);
    return FReply::Handled();
}

bool SWinkDock::MarkZone(const FGeometry& Geo, FVector2D End)
{
    const FVector2D Size = Geo.GetLocalSize();
    const float Scale = Geo.GetAccumulatedLayoutTransform().GetScale();
    Ink->Invalidate(EInvalidateWidgetReason::Paint);
    return Draft->Area.Mark(Start.X,Start.Y,End.X,End.Y,Size.X,Size.Y)
        && Draft->Area.Pixels(FMath::RoundToInt(Size.X*Scale),FMath::RoundToInt(Size.Y*Scale),bZoneVideo).W > 0;
}

FReply SWinkDock::LeaveZone(EZoneExit Reason)
{
    Draft->Area = {};
    Change(Draft->Points ? Mode::Drawing : Mode::Bar);
    if (Reason == EZoneExit::Failed) EndAttachment(false);
    else if (!CaptureRoot.IsEmpty()) RestoreReplyAfterAttachment(true);
    return FReply::Handled().ReleaseMouseCapture();
}

FReply SWinkDock::CommitZone()
{
    if (!Is(Mode::Choosing)) return FReply::Handled();
    Change(Mode::Bar);
    if (bZoneVideo)
    {
        if (!CanRecord()) return LeaveZone(EZoneExit::Failed);
        return BeginVideo();
    }
    if (!RequestCapture()) return LeaveZone(EZoneExit::Failed);
    return FReply::Handled();
}

FReply SWinkDock::BeginVideo()
{
    if (!CanRecord()) return FReply::Handled();
    LastVideoRequest = -100;
    // A cached Slate batch would keep a raw pointer to a retired, single-use drawer.
    ForceVolatile(true);
    bVideo = true;
    bFailed = false;
    VideoStarted = FPlatformTime::Seconds();
    VideoElapsed = 0;
    Change(Mode::Capturing);
    return FReply::Handled();
}

void SWinkDock::AbortVideo(bool Failed, bool bRestoreFocus)
{
    if (!bVideo) return;
    RetireVideoFrame();
    ForceVolatile(false);
    if (VideoSize.X) Session.VideoCancel();
    bFailed = Failed;
    bVideo = bEncoding = false;
    Draft->Area = {};
    VideoSize = FIntPoint::ZeroValue;
    FrameBytes.Empty();
    Change(Mode::Bar);
    EndAttachment(false, bRestoreFocus);
}

FReply SWinkDock::CancelVideo()
{
    AbortVideo(false, true);
    return FReply::Handled();
}

FReply SWinkDock::StopVideo()
{
    if (bVideo && !bEncoding)
    {
        RetireVideoFrame();
        ForceVolatile(false);
        const int32 End = FMath::Clamp(int32((FPlatformTime::Seconds()-VideoStarted)*1000), FMath::Max(VideoElapsed, LastVideoRequest)+1, 45000);
        if (!VideoSize.X || !Session.VideoFinish(End)) AbortVideo(true);
        else
        {
            bEncoding = true;
            FrameBytes.SetNumUninitialized(8000000);
            VideoStarted = FPlatformTime::Seconds();
        }
    }
    return FReply::Handled();
}

void SWinkDock::TickVideo()
{
    if (!bPaired || !FSlateApplication::IsInitialized() ||
        (VideoFrame && FPlatformTime::Seconds() - VideoFrame->Requested >= 2.)) return AbortVideo(true);
    const double Seconds = FPlatformTime::Seconds()-VideoStarted;
    if (bEncoding)
    {
        const int32 Count = Session.VideoPoll(FrameBytes.GetData(), FrameBytes.Num());
        if (!Count && Seconds < 20) return;
        if (Count <= 0 || Count > FrameBytes.Num()) return AbortVideo(true);
        FrameBytes.SetNum(Count);
        Draft->Area = {};
        VideoSize = FIntPoint::ZeroValue;
        bEncoding = bVideo = false;
        Write();
        if (!AttachEncoded(MoveTemp(FrameBytes),2)) { FrameBytes.Empty(); bFailed = true; Change(Mode::Bar); }
        EndAttachment(MediaKind == 2);
        return;
    }
    if (Seconds >= 45) { StopVideo(); return; }
    VideoElapsed = int32(Seconds*1000);
}

bool SWinkDock::WantsVideoFrame() const
{
    if (!bVideo || bEncoding) return false;
    if (VideoFrame) return true;
    // The UI ticker can fire 99 ms apart. Schedule from actual game draws in the
    // encoder's millisecond time base so the bridge never drops a too-early frame.
    const double Millis = (FPlatformTime::Seconds() - VideoStarted) * 1000.;
    return Millis < 45000. && Millis >= LastVideoRequest + 100;
}

void SWinkDock::DrawVideo(SWindow* Window, FIntRect View, FIntPoint Extent)
{
    if (!WantsVideoFrame()) return;
    const auto Crop = Draft->Area.Pixels(View.Width(), View.Height(), true);
    const FIntPoint Size(Crop.W,Crop.H);
    if (!Window || Size.X < 32 || Size.Y < 32 || Size.X > 4096 || Size.Y > 4096 ||
        Size.X * Size.Y > 4096 * 2160 || (VideoSize.X && VideoView != View)) return AbortVideo(true);
    const FIntPoint Origin = View.Min + FIntPoint(Crop.X,Crop.Y);
    const FIntRect Rect(Origin,Origin+Size);
    auto Request = [&]
    {
        const double Millis = (FPlatformTime::Seconds() - VideoStarted) * 1000.;
        if (Millis >= 45000. || Millis < LastVideoRequest + 100) return;
        LastVideoRequest = int32(Millis);
        VideoView = View;
        VideoFrame = MakeShared<FVideoFrame, ESPMode::ThreadSafe>();
        VideoFrame->Owner = Window;
        VideoFrame->Extent = Extent;
        VideoFrame->Rect = Rect;
        VideoFrame->Elapsed = LastVideoRequest;
        Invalidate(EInvalidateWidgetReason::Paint);
    };
    if (!VideoFrame) return Request();
    if (VideoFrame->Rect != Rect || VideoFrame->Owner != Window || VideoFrame->Extent != Extent ||
        VideoView != View || FPlatformTime::Seconds() - VideoFrame->Requested >= 2.) return AbortVideo(true);
    if (!VideoFrame->Done.load(std::memory_order_acquire)) return;
    const int32 Elapsed = VideoFrame->Elapsed;
    TArray<FColor> Pixels = MoveTemp(VideoFrame->Pixels);
    RetireVideoFrame();
    if (Pixels.Num() != Size.X * Size.Y) return AbortVideo(true);
    if (!VideoSize.X)
    {
        if (bZoneAudio && !ZoneVoiceAvailable()) return AbortVideo(true);
        const auto Begin = bZoneAudio ? Session.VideoWithVoice : Session.VideoBegin;
        if (!Begin(Size.X,Size.Y,10)) return AbortVideo(true);
        VideoSize = FIntPoint(Size.X,Size.Y);
        FrameBytes.SetNumUninitialized(Pixels.Num()*4);
    }
    if (VideoSize != FIntPoint(Size.X,Size.Y)) return AbortVideo(true);
    uint8* Dest = FrameBytes.GetData();
    for (int32 Y=Size.Y-1; Y>=0; --Y)
        for (int32 X=0; X<Size.X; ++X)
        {
            const FColor& Pixel = Pixels[Y*Size.X+X];
            *Dest++ = Pixel.R; *Dest++ = Pixel.G; *Dest++ = Pixel.B; *Dest++ = 255;
        }
    if (Session.VideoFrame(FrameBytes.GetData(), FrameBytes.Num(), Elapsed) < 0) return AbortVideo(true);
    Request();
}
#endif
