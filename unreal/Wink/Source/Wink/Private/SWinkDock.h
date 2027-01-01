#pragma once
#include "WinkBuild.h"

#if WINK_DEVELOPMENT
#include "Interfaces/IPluginManager.h"
#include "Fonts/CompositeFont.h"
#if PLATFORM_MAC
#include "Misc/ScopeLock.h"
#endif
#include "SWinkInk.h"
#include "WinkSession.h"
#include "Widgets/Input/SEditableTextBox.h"
#include "Widgets/Layout/SScrollBox.h"
#include "WinkPlacement.h"
#include "SWinkCounter.h"
#include "WinkTextLayout.h"
#include "SWinkPixels.h"
#include "Slate/DeferredCleanupSlateBrush.h"
#include "Internationalization/BreakIterator.h"
#include "Internationalization/IBreakIterator.h"
#include "WinkIcons.h"
#include "Brushes/SlateDynamicImageBrush.h"
#include "Brushes/SlateRoundedBoxBrush.h"
#include "Framework/Application/SlateApplication.h"
#include "Misc/Base64.h"
#include "Misc/Compression.h"
#include "Styling/CoreStyle.h"
#include "Widgets/Images/SImage.h"
#include "Widgets/Input/SButton.h"
#include "Widgets/Input/SMultiLineEditableTextBox.h"
#include "Widgets/Layout/SBorder.h"
#include "Widgets/Layout/SBox.h"
#include "Widgets/Layout/SScaleBox.h"
#include "Widgets/SOverlay.h"
#include "Widgets/Text/STextBlock.h"

class SWinkWaveform final : public SLeafWidget
{
public:
    SLATE_BEGIN_ARGS(SWinkWaveform) {}
    SLATE_END_ARGS()
    void Construct(const FArguments&) {}
    FVector2D ComputeDesiredSize(float) const override { return FVector2D(44,BarHeight); }
    void Reset(bool Compact)
    {
        BarHeight = Compact ? 44 : 56;
        Levels.Reset();
        Invalidate(EInvalidateWidgetReason::Layout);
    }
    void Sample(int32 Level)
    {
        if (Levels.Num() == 64) Levels.RemoveAt(0);
        Levels.Add(FMath::Clamp(Level*.001f,.05f,1.f));
        Invalidate(EInvalidateWidgetReason::Paint);
    }
    int32 OnPaint(const FPaintArgs&, const FGeometry& Geo, const FSlateRect&, FSlateWindowElementList& Out,
        int32 Layer, const FWidgetStyle&, bool) const override
    {
        const auto Size = Geo.GetLocalSize();
        const int32 Count = FMath::Max(6, int32((Size.X+4)/8));
        const int32 Start = FMath::Max(0, Levels.Num()-Count);
        for (int32 I=0; I<Count; ++I)
        {
            const bool Heard = Levels.IsValidIndex(Start+I);
            const float Height = Heard ? 8+(BarHeight-8)*Levels[Start+I] : 8;
            const FVector2f Offset(Size.X+4-(Count-I)*8, (Size.Y-Height)*.5);
            FSlateDrawElement::MakeBox(Out,Layer,Geo.ToPaintGeometry(FVector2f(4,Height),FSlateLayoutTransform(Offset)),
                &Bar, ESlateDrawEffect::None, Heard ? ActiveBar : IdleBar);
        }
        return Layer;
    }
private:
    TArray<float> Levels;
    float BarHeight = 56;
    FSlateRoundedBoxBrush Bar{FLinearColor::White,2.f};
    const FLinearColor ActiveBar = FLinearColor::FromSRGBColor(FColor(255,61,139));
    const FLinearColor IdleBar = FLinearColor::FromSRGBColor(FColor(230,224,215));
};

class SWinkDock final : public SCompoundWidget
{
    using Mode = WinkDraft::Mode;
    using Brush = TSharedPtr<FSlateDynamicImageBrush>;

public:
    SLATE_BEGIN_ARGS(SWinkDock) : _StartSession(true) {}
        SLATE_ARGUMENT(bool, StartSession)
    SLATE_END_ARGS()

    bool SetContext(const TMap<FString,FString>& Defaults, const TMap<FString,FString>& Screen)
    {
        if (!Session.Available || !Session.Screen) return false;
        auto Encode = [](const TMap<FString,FString>& Fields, FString& Output)
        {
            auto Writer = TJsonWriterFactory<TCHAR,TCondensedJsonPrintPolicy<TCHAR>>::Create(&Output);
            Writer->WriteObjectStart();
            for (const auto& Pair : Fields)
            {
                if (Pair.Key.Len() > 65536 || Pair.Value.Len() > 65536) return false;
                Writer->WriteValue(Pair.Key,Pair.Value);
                if (Output.Len() > 65536) return false;
            }
            Writer->WriteObjectEnd();
            return Writer->Close() && FTCHARToUTF8(*Output).Length() <= 65536;
        };
        FString Base, Current;
        if (!Encode(Defaults,Base) || !Encode(Screen,Current)) return false;
        return Session.Screen(TCHAR_TO_UTF8(*Base),TCHAR_TO_UTF8(*Current))==1;
    }

    void Construct(const FArguments& Args)
    {
        if (Args._StartSession) Session.Start();
        SetVisibility(EVisibility::SelfHitTestInvisible);
        Load(Right, TEXT("Wink.Mark.Right"), WinkIcons::MarkRight, 192);
        Load(Left, TEXT("Wink.Mark.Left"), WinkIcons::MarkLeft, 192);
        Load(CloseRight, TEXT("Wink.Close.Right"), WinkIcons::CloseRight, 168);
        Load(CloseLeft, TEXT("Wink.Close.Left"), WinkIcons::CloseLeft, 168);
        Load(Pencil, TEXT("Wink.Draw"), WinkIcons::Draw);
        Load(Selected, TEXT("Wink.Drawing"), WinkIcons::Drawing);
        Load(Camera, TEXT("Wink.Camera"), WinkIcons::Capture);
        Load(Record, TEXT("Wink.Record"), WinkIcons::Record);
        Load(Eraser, TEXT("Wink.Erase"), WinkIcons::Erase);
        Load(Chat, TEXT("Wink.Chat"), WinkIcons::Chat);
        Load(Queue, TEXT("Wink.Queue"), WinkIcons::Queue);
        Load(ChatAccent, TEXT("Wink.ChatAccent"), WinkIcons::ChatAccent);
        Load(CameraAccent, TEXT("Wink.CameraAccent"), WinkIcons::CaptureAccent);
        Load(VoiceAccent, TEXT("Wink.VoiceAccent"), WinkIcons::VoiceAccent);
        Load(RecordAccent, TEXT("Wink.RecordAccent"), WinkIcons::RecordAccent);
        Load(Send, TEXT("Wink.Send"), WinkIcons::Send);
        Load(SendActive, TEXT("Wink.SendActive"), WinkIcons::SendActive);
        Load(Offline, TEXT("Wink.Offline"), WinkIcons::Offline);
        Load(NodeTablet,TEXT("Wink.Tablet"),WinkIcons::Tablet,60);
        Load(NodeCloud,TEXT("Wink.Cloud"),WinkIcons::Cloud,60);
        Load(NodeMonitor,TEXT("Wink.Monitor"),WinkIcons::Monitor,60);
        Load(NodeSpark,TEXT("Wink.Spark"),WinkIcons::Spark,60);
        Load(NodeDuplex,TEXT("Wink.Duplex"),WinkIcons::Duplex,42);
        Load(QueueAccent, TEXT("Wink.QueueAccent"), WinkIcons::QueueAccent);
        Load(Alert,TEXT("Wink.Alert"),WinkIcons::Alert);
        Load(TickIcon,TEXT("Wink.TickIcon"),WinkIcons::TickIcon);
        Load(CheckLight, TEXT("Wink.CheckLight"), WinkIcons::CheckLight);
        Load(PlayIcon,TEXT("Wink.Play"),WinkIcons::Play);
        Load(Mic, TEXT("Wink.Mic"), WinkIcons::Voice);
        Load(Cross, TEXT("Wink.Cross"), WinkIcons::Close,80);
        Load(NextIcon,TEXT("Wink.Next"),WinkIcons::ChevronRight);
        Load(CopyIcon,TEXT("Wink.Copy"),WinkIcons::Copy);
        Load(CopyAccent,TEXT("Wink.CopyAccent"),WinkIcons::CopyAccent);
        Load(CheckAccent,TEXT("Wink.CheckAccent"),WinkIcons::CheckAccent);
        Load(BackIcon, TEXT("Wink.Back"), WinkIcons::ChevronLeft);
        TabStyle.SetNormal(FSlateNoResource()).SetHovered(FSlateNoResource())
            .SetPressed(PressedPill).SetDisabled(FSlateNoResource());
        HistoryStyle.SetTopShadowBrush(FSlateNoResource()).SetBottomShadowBrush(FSlateNoResource());
        ButtonStyle.SetNormal(FSlateNoResource()).SetHovered(Hover).SetPressed(Hover).SetDisabled(FSlateNoResource());

        ChildSlot
        [
            SNew(SOverlay)
            .Visibility(EVisibility::SelfHitTestInvisible)
            + SOverlay::Slot()
            [
                SAssignNew(Ink, SWinkInk, Draft)
                .Visibility_Lambda([this] { return Is(Mode::Drawing) ? EVisibility::Visible : EVisibility::HitTestInvisible; })
            ]
            + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Top).Padding(12)
            [
                SNew(SBorder).BorderImage(&Card).Visibility_Lambda([this]{ return Is(Mode::Choosing) ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
                .Padding(10)
                [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),13))
                    .Text_Lambda([this]{ return FText::FromString(bZoneTooSmall ? TEXT("Choose a larger area") : TEXT("Drag an area or tap for everything")); })]
            ]
            + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Bottom).Padding(12)
            [
                SNew(SBorder).BorderImage(&Card).Visibility_Lambda([this]{ return Visible(Is(Mode::Choosing)); }).Padding(4)
                [
                    SNew(SHorizontalBox)
                    + SHorizontalBox::Slot().AutoWidth()
                    [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(10)
                        .Visibility_Lambda([this]{ return Visible(Is(Mode::Choosing) && bZoneVideo && ZoneVoiceAvailable()); })
                        .OnClicked(this,&SWinkDock::ToggleZoneVoice)
                        .AccessibleText_Lambda([this]{ return FText::FromString(bZoneAudio ? TEXT("Turn microphone off") : TEXT("Turn microphone on")); })
                        [SNew(STextBlock).Text_Lambda([this]{ return FText::FromString(bZoneAudio ? TEXT("Mic on") : TEXT("Mic off")); })
                            .ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),14))]]
                    + SHorizontalBox::Slot().AutoWidth()
                    [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(12).OnClicked(this,&SWinkDock::WholeZone)
                        [SNew(STextBlock).Text(FText::FromString(TEXT("Whole screen"))).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),14))]]
                    + SHorizontalBox::Slot().AutoWidth()
                    [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(12).OnClicked(this,&SWinkDock::CancelZone)
                        [SNew(STextBlock).Text(FText::FromString(TEXT("Cancel"))).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),14))]]
                ]
            ]
            + SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top)
            .Padding(TAttribute<FMargin>::CreateLambda([this]{
                const auto Mark = Inset();
                return FMargin(Mark.Left + (Position.Left ? 76.f : -74.f), Mark.Top+17.f,0,0);
            }))
            [
                SNew(SBox).WidthOverride(62).HeightOverride(30)
                .Visibility_Lambda([this]{ return Visible(bVideo); })
                [
                    SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(0).OnClicked(this,&SWinkDock::StopVideo)
                    .AccessibleText_Lambda([this]{ return RecordingLabel(true); })
                    .IsEnabled_Lambda([this]{ return !bEncoding && VideoSize.X > 0; })
                    [
                        SNew(SBorder).BorderImage(&TimerPill).Padding(0).HAlign(HAlign_Center).VAlign(VAlign_Center)
                        [
                            SNew(SHorizontalBox)
                            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,6,0)
                            [SNew(SBox).WidthOverride(7).HeightOverride(7)[SNew(SImage).Image(&TimerDot)]]
                            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                            [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),13))
                                .Text_Lambda([this]{ return FText::FromString(bEncoding ? FString(TEXT("…")) :
                                    FString::Printf(TEXT("0:%02d"), VideoElapsed/1000)); })]
                        ]
                    ]
                ]
            ]
            + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Top).Padding(12)
            [
                SNew(SBorder).BorderImage(&Card).Padding(0).Visibility_Lambda([this]{ return Visible(bVideo); })
                [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(10).OnClicked(this,&SWinkDock::CancelVideo)
                    [SNew(STextBlock).Text(FText::FromString(TEXT("Cancel"))).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),14))]]
            ]
            + SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top).Padding(TAttribute<FMargin>::CreateSP(this, &SWinkDock::Inset))
            [
                SNew(SBox).WidthOverride(64).HeightOverride(64).Cursor(EMouseCursor::Hand)
                .AccessibleText_Lambda([this]{
                    return FText::FromString(!bPaired ? FString(TEXT("Connections, not paired")) :
                        MarkCount == TEXT("?") ? FString(TEXT("Agent is asking you")) :
                        InboxCount.IsEmpty() ? FString(TEXT("Instructions")) : FString(TEXT("Instructions, ")) + InboxCount);
                })
                .Visibility_Lambda([this] { return bVideo ? EVisibility::HitTestInvisible : Visible(Is(Mode::Folded)); })
                [
                    SNew(SOverlay).Visibility(EVisibility::HitTestInvisible)
                    + SOverlay::Slot()[SNew(SImage).Image_Lambda([this] { return (Position.Left ? Left : Right).Get(); })]
                    + SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top)
                    .Padding(TAttribute<FMargin>::CreateLambda([this]{ const float Extra = BadgeExtra(MarkCount) * .5f;
                        return FMargin((Position.Left ? -6.f : 46.f) - Extra, -6.f, -6.f - Extra, 0); }))
                    [
                        SNew(SBox).WidthOverride_Lambda([this]{ return FOptionalSize(24.f + BadgeExtra(MarkCount)); }).HeightOverride(24).Visibility_Lambda([this]{ return Visible(!bPaired || !MarkCount.IsEmpty()); })
                        [
                            SNew(SBorder).BorderImage_Lambda([this]()->const FSlateBrush*{ return bPaired ? &PendingBadge : &Badge; }).Padding(0).HAlign(HAlign_Center).VAlign(VAlign_Center)
                            [
                                SNew(STextBlock).Text_Lambda([this]{ return FText::FromString(bPaired ? MarkCount : FString(TEXT("!"))); })
                                .ColorAndOpacity_Lambda([this]{ return FSlateColor(bPaired ? InkColor : FLinearColor::White); })
                                .Font(Font(TEXT("Inter-SemiBold.ttf"),11))
                            ]
                        ]
                    ]
                ]
            ]
            + SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top).Padding(TAttribute<FMargin>::CreateSP(this, &SWinkDock::BarInset))
            [
                SAssignNew(BarBox, SBox).Visibility(EVisibility::Collapsed)
                [
                    SAssignNew(BarScale, SScaleBox).Stretch(EStretch::ScaleToFit).StretchDirection(EStretchDirection::DownOnly)

                ]
            ]
            + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Top).Padding(16)
            [
                SNew(SBorder).BorderImage(&Card).Padding(12)
                .Visibility_Lambda([this]{ return bFailed && (Is(Mode::Bar) || Is(Mode::Drawing)) ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
                [SNew(STextBlock).ColorAndOpacity(InkColor).Text(FText::FromString(TEXT("Capture failed. Try again.")))]
            ]
            + SOverlay::Slot()
            [
                SNew(SBorder).BorderImage(FCoreStyle::Get().GetBrush("NoBrush"))
                .Visibility_Lambda([this]{ return Visible(Is(Mode::Writing) && !bAccount && Picture.IsValid()); })
                .OnMouseButtonDown_Lambda([this](const FGeometry&, const FPointerEvent& Event){
                    return Event.GetEffectingButton()==EKeys::LeftMouseButton ? Fold() : FReply::Handled();
                })
            ]
            + SOverlay::Slot().Padding(TAttribute<FMargin>::CreateLambda([this]{
                if (!bAccount || !bPaired || bDetails) return FMargin(16);
                if (!ThreadId.IsEmpty()) return FMargin(8,16);
                const auto Edge = WinkPlacement::InboxInsets(SafeArea());
                return FMargin(Edge.Left, Edge.Top, Edge.Right, Edge.Bottom);
            }))
            [
                SAssignNew(PanelHost,SBox).HAlign(HAlign_Center).VAlign(VAlign_Center).Visibility(EVisibility::Collapsed)
            ]
            + SOverlay::Slot()
            [SAssignNew(PreviewLayer,SBox).Visibility(EVisibility::Collapsed)]
        ];
        EditorBox = SNew(SBox).Visibility(EVisibility::Collapsed).Padding(FMargin(0,0,0,2))
        [
            SNew(SScaleBox).Stretch(EStretch::ScaleToFit).StretchDirection(EStretchDirection::DownOnly)
            [Composer()]
        ];
        AccountBox = SNew(SBox).Visibility(EVisibility::Collapsed)
        [
            SNew(SScaleBox).Stretch(EStretch::ScaleToFit).StretchDirection(EStretchDirection::DownOnly)
            [
                SNew(SOverlay)
                + SOverlay::Slot()[SNew(SBox).Visibility_Lambda([this]{ return Visible(!bPaired || bDetails); })[Account()]]
                + SOverlay::Slot()[SAssignNew(InboxBox,SBox).Visibility_Lambda([this]{ return Visible(bPaired && !bDetails); })]
            ]
        ];
    }

    bool Is(Mode Value) const { return Draft->Current == Value; }

    void LayoutBar()
    {
        if (!Ticked.IsEmpty()) FinishResolution();
        if (Is(Mode::Writing))
            PanelHost->SetVAlign(bAccount && bPaired && !bDetails && ThreadId.IsEmpty() ? VAlign_Top : VAlign_Center);
        if (HasOnlineLink && bAccount && !bDetails && Is(Mode::Writing) && ThreadId.IsEmpty())
            CheckLinkMotion();
        if (bAlignHistory && bAccount && !bDetails && Is(Mode::Writing))
        {
            // Wrapped text settles after the first prepass. Finish alignment once at the final extent.
            if (const auto List = History.Pin(); List && List->GetCachedGeometry().GetLocalSize().Y > 0)
            {
                List->ScrollToEnd();
                bAlignHistory = false;
            }
        }
        if (bAccount && bPaired && !bDetails && Is(Mode::Writing) && (!FMath::IsNearlyEqual(HistoryHeight,Room()) || !FMath::IsNearlyEqual(HistoryWidth,InboxWidth())))
            bInboxDirty = true;
        if (!Is(Mode::Bar) && !Is(Mode::Drawing)) return;
        const FVector2D Size = GetCachedGeometry().GetLocalSize();
        const auto Next = Position.Shape(Size.X, Size.Y, SafeArea(), Is(Mode::Drawing));
        if (Next.Flat == Form.Flat && Next.Compact == Form.Compact && Next.Reverse == Form.Reverse
            && Next.Width == Form.Width && Next.Height == Form.Height) return;
        Form = Next;
        BarScale->SetContent(Toolbar());
    }

    void UpdateActivity(bool bApplicationActive)
    {
        if (!bApplicationActive) ClearThumbnails();
        if (!Session.Available || !Session.Active || LastActive == int32(bApplicationActive)) return;
        if (Session.Active(int32(bApplicationActive)) == 1)
        {
            LastActive = int32(bApplicationActive);
            if (!bApplicationActive) ThumbnailTask.Empty();
        }
    }

    void StopPreview();
    void Drain();
    void TickVoice();
    void AbortVoice(bool Failed);
    bool RecordingGame() const { return bVideo; }
    void TickVideo();
    bool WantsVideoFrame() const;
    void DrawVideo(SWindow* Window, FIntRect View, FIntPoint Extent);
    int32 OnPaint(const FPaintArgs& Args, const FGeometry& Geo, const FSlateRect& Cull, FSlateWindowElementList& Out,
        int32 Layer, const FWidgetStyle& Style, bool Enabled) const override;
    void AbortVideo(bool Failed, bool bRestoreFocus = false);

    bool SupportsKeyboardFocus() const override { return Is(Mode::Choosing) || bVideo || bAccount || PreviewImage.IsValid() || MixedKind>=0; }

    // Accept only an explicitly supplied encoded recording. This does not start capture.
    bool AttachEncoded(TArray<uint8>&& Bytes, int32 Kind)
    {
        if (!Session.Available || !Session.Media || !bPaired || !Is(Mode::Writing) || bAccount || bSubmitting ||
            Picture || MediaKind || (Kind != 1 && Kind != 2) || Bytes.IsEmpty()) return false;
        MediaKind = Kind;
        Recording = MoveTemp(Bytes);
        return true;
    }

    bool RequestCapture()
    {
        if (bVideo || bSubmitting || MediaKind || !Draft->RequestCapture()) return false;
        // Hide the entire subtree for a full tick. Apply normalized ink once to the returned pixels.
        SetVisibility(EVisibility::Hidden);
        return true;
    }

    void FinishCapture(TArray<FColor>& Pixels, FIntVector Size);

    FReply OnPreviewKeyDown(const FGeometry&, const FKeyEvent& Event) override
    {
        if (Event.GetKey()==EKeys::Escape && Is(Mode::Choosing)) return CancelZone();
        if (Event.GetKey()==EKeys::Escape && bVideo) return CancelVideo();
        if (PreviewImage || MixedKind>=0)
        {
            if (MixedKind>=0 && Event.GetKey()==EKeys::Left) return ChooseFile(MixedKind);
            if (MixedKind>=0 && Event.GetKey()==EKeys::Right) return ChooseFile(1);
            if (Event.GetKey() == EKeys::Escape) return HidePreview();
            if (Event.GetKey() == EKeys::Tab || Event.IsCommandDown() || Event.IsControlDown()) return FReply::Handled();
            return FReply::Unhandled();
        }
        if (Is(Mode::Writing) && Event.GetKey()==EKeys::Enter && (Event.IsCommandDown() || Event.IsControlDown()))
        {
            if (!bAccount && CanSubmit()) return Submit();
            if (bAccount && bPaired && !bDetails && !ThreadId.IsEmpty() && CanRespond())
                return Respond(ThreadId,ReplyQuestion,-1);
            return FReply::Handled();
        }
        if (bAccount && bPaired && !bDetails && !ThreadId.IsEmpty() && FollowUp && FollowUp->GetText().IsEmpty() &&
            !Event.IsShiftDown() && !Event.IsAltDown() && !Event.IsCommandDown() && !Event.IsControlDown())
        {
            if (Event.GetKey() == EKeys::Left) return Navigate(-1);
            if (Event.GetKey() == EKeys::Right) return Navigate(1);
        }
        if (Event.GetKey() == EKeys::Escape && !CaptureRoot.IsEmpty()) { AbortVoice(false); AbortVideo(false, true); EndAttachment(false); return FReply::Handled(); }
        if (Event.GetKey() == EKeys::Escape && Is(Mode::Writing))
            return bAccount ? Back() : Fold();
        return FReply::Unhandled();
    }

    FReply OnMouseButtonDown(const FGeometry& Geo, const FPointerEvent& Event) override
    {
        if ((!Is(Mode::Folded) && !Is(Mode::Choosing)) || Event.GetEffectingButton() != EKeys::LeftMouseButton) return FReply::Unhandled();
        if (Is(Mode::Choosing)) Draft->Area = {};
        Start = Geo.AbsoluteToLocal(Event.GetScreenSpacePosition());
        bDragging = false;
        return FReply::Handled().CaptureMouse(SharedThis(this));
    }

    FReply OnMouseMove(const FGeometry& Geo, const FPointerEvent& Event) override
    {
        if (!HasMouseCapture()) return FReply::Unhandled();
        Pointer = Geo.AbsoluteToLocal(Event.GetScreenSpacePosition());
        if (Is(Mode::Choosing))
        {
            MarkZone(Geo,Pointer);
            return FReply::Handled();
        }
        bDragging |= (Pointer - Start).SizeSquared() > 36;
        if (bDragging)
        {
            const FVector2D Size = Geo.GetLocalSize();
            Position.Drag(Pointer.X, Pointer.Y, Size.X);
            Invalidate(EInvalidateWidgetReason::Layout);
        }
        return FReply::Handled();
    }

    FReply OnMouseButtonUp(const FGeometry& Geo, const FPointerEvent& Event) override
    {
        if (!HasMouseCapture() || Event.GetEffectingButton() != EKeys::LeftMouseButton) return FReply::Unhandled();
        if (Is(Mode::Choosing))
        {
            if (MarkZone(Geo,Geo.AbsoluteToLocal(Event.GetScreenSpacePosition()))) CommitZone();
            else bZoneTooSmall = true;
        }
        else if (!bDragging) Change(Mode::Bar);
        bDragging = false;
        return FReply::Handled().ReleaseMouseCapture();
    }

    void OnMouseCaptureLost(const FCaptureLostEvent& Event) override
    {
        bDragging = false;
        if (Is(Mode::Choosing)) { Draft->Area = {}; Ink->Invalidate(EInvalidateWidgetReason::Paint); }
        SCompoundWidget::OnMouseCaptureLost(Event);
    }

private:
    static EVisibility Visible(bool Show) { return Show ? EVisibility::Visible : EVisibility::Collapsed; }
    static FLinearColor Color(uint8 R, uint8 G, uint8 B) { return FLinearColor::FromSRGBColor(FColor(R,G,B)); }

    using CaptureBrush = TSharedPtr<FDeferredCleanupSlateBrush>;
    struct FSavedDrawing
    {
        FGuid Id;
        FString Root, Question, Text;
        TArray<uint8> Image, Audio;
        bool Serialize(FArchive& Ar);
    };
    TArray<FSavedDrawing> Drawings;
    FGuid ResumedDrawing;
    bool bQueuedDrawing = false;
    bool UpdateDrawing(FSavedDrawing* Replacement);
    FString DrawingRoot, DrawingQuestion, LastDrawingRoot;
    WinkDraft::State EditableInk;
    bool bArchiveReady = false;
    bool LoadDrawings();
    bool SaveDrawings(TArray<FSavedDrawing>& Cards);
    bool ParkDrawing();
    void ClearCard();
    FReply ResumeDrawing(FGuid Id);
    FReply ChatDrawing();
    FReply CloseCard();
    static CaptureBrush ScreenshotBrush(int32 Width, int32 Height, const TArray<uint8>& Bytes);
    static Brush MakeBrush(FName Name, int W, int H, const TArray<uint8>& Data)
    {
        return FSlateDynamicImageBrush::CreateWithImageData(Name, FVector2D(W,H), Data,
            FLinearColor::White, ESlateBrushTileType::NoTile, ESlateBrushImageType::FullColor);
    }

    void Load(Brush& Target, const TCHAR* Name, const char* Encoded, int Side = 72)
    {
        TArray<uint8> Compressed, Raw;
        Raw.SetNumUninitialized(Side * Side * 4);
        if (FBase64::Decode(FString(ANSI_TO_TCHAR(Encoded)), Compressed) &&
            FCompression::UncompressMemory(NAME_Zlib, Raw.GetData(), Raw.Num(), Compressed.GetData(), Compressed.Num()))
            Target = MakeBrush(FName(Name), Side, Side, Raw);
    }

    void Change(Mode Next)
    {
        if (Next!=Mode::Writing) StopPreview();
        if (Next==Mode::Choosing || Is(Mode::Choosing))
            SetVisibility(Next==Mode::Choosing ? EVisibility::Visible : EVisibility::SelfHitTestInvisible);
        Draft->Current = Next;
        LayoutBar();
        BarBox->SetVisibility(Visible(Is(Mode::Bar) || Is(Mode::Drawing)));
        // Mount only one card. Hidden drafts stay in memory, outside the paint and input trees.
        if (Is(Mode::Writing)) PanelHost->SetContent((bAccount ? AccountBox : EditorBox).ToSharedRef());
        else PanelHost->SetContent(SNullWidget::NullWidget);
        PanelHost->SetVisibility(Is(Mode::Writing) ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed);
        AccountBox->SetVisibility(Is(Mode::Writing) && bAccount ? EVisibility::Visible : EVisibility::Collapsed);
        EditorBox->SetVisibility(Is(Mode::Writing) && !bAccount ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed);
        Invalidate(EInvalidateWidgetReason::Layout | EInvalidateWidgetReason::Paint);
    }

    FReply Write()
    {
        Change(Mode::Writing);
        FSlateApplication::Get().SetKeyboardFocus(Editor, EFocusCause::SetDirectly);
        return FReply::Handled();
    }

    FReply Fold()
    {
        if (!CaptureRoot.IsEmpty() && !Draft->Points) { AbortVoice(false); EndAttachment(false); return FReply::Handled(); }
        if (bSubmitting || (Picture && bVoice)) return FReply::Handled();
        AbortVoice(false);
        if (bQueuedDrawing) return Discard();
        if (Picture && bPaired && !ParkDrawing()) return FReply::Handled();
        const bool Restore = Editor->HasKeyboardFocus() || Editor->HasFocusedDescendants();
        Change(Mode::Folded);
        if (Restore) FSlateApplication::Get().SetUserFocusToGameViewport(0);
        return FReply::Handled();
    }

    TSharedRef<SWidget> Action(const TCHAR* Label, const FSlateBrush* Image, FOnClicked Click,
        TAttribute<bool> Enabled = true, int Size = 48)
    {
        const int IconSize = Size == 56 ? 56 : Size == 32 ? 16 : Size == 36 && Image != Cross.Get() ? 18 : Size == 36 || Size == 40 ? 20 : 24;
        return SNew(SBox).WidthOverride(Size == 48 ? Form.ButtonWidth : Size)
            .HeightOverride(Size == 48 && Form.Compact && !Form.Flat ? 44 : Size)
        [
            SNew(SButton).ButtonStyle(&ButtonStyle).IsFocusable(true).ContentPadding(0)
            .HAlign(HAlign_Center).VAlign(VAlign_Center).ToolTipText(FText::FromString(Label)).AccessibleText_Lambda([this,Image,Name=FText::FromString(Label)]{ return Image==Mic.Get() && bVoice ? RecordingLabel(false) : Name; })
            .IsEnabled(Enabled).OnClicked(Click)
            [
                SNew(SBox).WidthOverride(IconSize).HeightOverride(IconSize)
                [
                    SNew(SImage).Image_Lambda([this, Image, Size]() -> const FSlateBrush*
                    {
                        if (Size == 56) return (Position.Left ? CloseLeft : CloseRight).Get();
                        return Image == Pencil.Get() && Is(Mode::Drawing) ? Selected.Get() : Image;
                    })
                ]
            ]
        ];
    }

    TSharedRef<SWidget> Group(TSharedRef<SWidget> Top, TSharedRef<SWidget> Bottom)
    {
        const float Pad = Form.Compact && !Form.Flat ? 2 : 4;
        auto Pair = SNew(SStackBox).Orientation(Form.Flat ? Orient_Horizontal : Orient_Vertical);
        Pair->AddSlot().AutoSize().HAlign(HAlign_Center).VAlign(VAlign_Center)[Top];
        Pair->AddSlot().AutoSize().HAlign(HAlign_Center).VAlign(VAlign_Center)
            .Padding(0, Form.Compact ? 0 : 4, 0, 0)[Bottom];
        return SNew(SBorder).BorderImage(&Surface).Padding(Form.Flat ? 4 : 0, Form.Flat ? 0 : Pad)[Pair];
    }

    TSharedRef<SWidget> Toolbar()
    {
        const auto Take = Action(TEXT("Capture viewport"), Camera.Get(), FOnClicked::CreateSP(this, &SWinkDock::Take),
            TAttribute<bool>::CreateLambda([this]{ return !bSubmitting && !MediaKind && Draft->CanCapture(); }));
        const auto PencilAction = Action(TEXT("Draw"), Pencil.Get(), FOnClicked::CreateSP(this, &SWinkDock::ToggleDraw),
            TAttribute<bool>::CreateLambda([this]{ return !MediaKind && Draft->CanDraw(); }));
        const auto Erase = Action(TEXT("Erase"), Eraser.Get(), FOnClicked::CreateSP(this, &SWinkDock::EraseInk),
            TAttribute<bool>::CreateLambda([this]{ return Draft->Points > 0; }));
        const auto WriteMessage = Action(Is(Mode::Drawing) ? TEXT("Write a message") : TEXT("Chat"),
            Chat.Get(), FOnClicked::CreateSP(this, &SWinkDock::ChatDrawing));
        if (Is(Mode::Drawing))
        {
            using D = WinkPlacement::Position::DrawingBar;
            const float Circle = D::Circle(Form);
            const auto Axis = Form.Flat ? Orient_Horizontal : Orient_Vertical;
            auto Tools = SNew(SStackBox).Orientation(Axis);
            Tools->AddSlot().AutoSize()
            [
                SNew(SOverlay)
                + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
                [SNew(SBox).WidthOverride(Circle).HeightOverride(Circle)
                    [SNew(SBorder).BorderImage(&Active).Padding(0)]]
                + SOverlay::Slot()[PencilAction]
            ];
            const FMargin Gap(Form.Flat ? D::Gap : 0, Form.Flat ? 0 : D::Gap, 0, 0);
            Tools->AddSlot().AutoSize().Padding(Gap)[Erase];
            Tools->AddSlot().AutoSize().Padding(Gap)[WriteMessage];
            const float Pad = Form.Compact && !Form.Flat ? D::CompactPad : D::Pad;
            const TSharedRef<SWidget> GroupBox = SNew(SBorder).BorderImage(&Surface).Padding(D::Pad, Pad)[Tools];
            const TSharedRef<SWidget> Mark = SNew(SBox).WidthOverride(D::Mark).HeightOverride(D::Mark)
            [
                SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(0)
                .AccessibleText(FText::FromString(TEXT("Open Wink"))).OnClicked(this, &SWinkDock::ToggleDraw)
                [SNew(SBox).Padding(-4)
                    [SNew(SImage).Image((Position.Left ? Left : Right).Get())]]
            ];
            auto Row = SNew(SStackBox).Orientation(Axis);
            Row->AddSlot().AutoSize()[Form.Reverse ? Mark : GroupBox];
            Row->AddSlot().AutoSize().Padding(Form.Flat ? D::Margin : 0, Form.Flat ? 0 : D::Margin, 0, 0)
                [Form.Reverse ? GroupBox : Mark];
            return SNew(SBox).WidthOverride(Form.Width).HeightOverride(Form.Height)
                [SNew(SBorder).BorderImage(&Capsule).Padding(D::Margin)[Row]];
        }
        const auto Draw = SNew(SBorder).Padding(0).BorderImage(&Surface)[PencilAction];
        TArray<TSharedRef<SWidget>> Parts{
            Group(Take, Action(TEXT("Record game"), Record.Get(), FOnClicked::CreateSP(this, &SWinkDock::StartVideo),
                TAttribute<bool>::CreateLambda([this]{ return CanRecord(); }))),
            Group(Draw, Erase),
            WriteMessage,
            SNew(SOverlay)
            + SOverlay::Slot()
            [
                Action(TEXT("Inbox"), Queue.Get(), FOnClicked::CreateSP(this, &SWinkDock::OpenAccount),
                    TAttribute<bool>::CreateLambda([this]{ return Session.Available && CaptureRoot.IsEmpty(); }))
            ]
            + SOverlay::Slot().HAlign(Position.Left ? HAlign_Left : HAlign_Right).VAlign(VAlign_Top)
            [
                SNew(SBox).WidthOverride_Lambda([this]{ return FOptionalSize(22.f + BadgeExtra(InboxCount)); }).HeightOverride(22)
                .Visibility_Lambda([this]{ return bPaired && !InboxCount.IsEmpty() ? EVisibility::HitTestInvisible : EVisibility::Collapsed; })
                [
                    SNew(SBorder).BorderImage(&PendingBadge).Padding(0).HAlign(HAlign_Center).VAlign(VAlign_Center)
                    [
                        SNew(STextBlock).Text_Lambda([this]{ return FText::FromString(InboxCount); })
                        .ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-SemiBold.ttf"),11))
                    ]
                ]
            ],
            Action(TEXT("Close Wink"), nullptr, FOnClicked::CreateSP(this, &SWinkDock::Fold), true, 56)
        };
        auto Row = SNew(SStackBox).Orientation(Form.Flat ? Orient_Horizontal : Orient_Vertical);
        for (int32 I = 0; I < Parts.Num(); ++I)
        {
            const int32 Index = Form.Reverse ? Parts.Num() - 1 - I : I;
            const bool ByClose = Form.Reverse ? I == 1 : I == 4;
            const float Gap = !I ? 0 : Form.Flat ? 6 : Form.Compact ? 2 : ByClose ? 12 : 8;
            Row->AddSlot().AutoSize().Padding(Form.Flat ? Gap : 0, Form.Flat ? 0 : Gap, 0, 0)
                [Parts[Index]];
        }
        return SNew(SBox).WidthOverride(Form.Width).HeightOverride(Form.Height)
            [SNew(SBorder).BorderImage(&Capsule).Padding(8)[Row]];
    }

    bool bZoneVideo = false, bZoneTooSmall = false, bZoneAudio = false;
    bool ZoneVoiceAvailable() const { return Session.VideoWithVoice && Session.VoiceAvailable && Session.VoiceAvailable()==1; }
    FReply ToggleZoneVoice() { bZoneAudio = !bZoneAudio && ZoneVoiceAvailable(); return FReply::Handled(); }
    FReply ChooseZone(bool Video);
    FReply Take() { return ChooseZone(false); }
    FReply StartVideo() { return ChooseZone(true); }
    enum class EZoneExit { Cancelled, Failed };
    FReply LeaveZone(EZoneExit Reason);
    FReply CancelZone() { return LeaveZone(EZoneExit::Cancelled); }
    FReply WholeZone() { Draft->Area = {}; return CommitZone(); }
    FReply CommitZone();
    bool MarkZone(const FGeometry& Geo, FVector2D End);
    FText RecordingLabel(bool Video) const;
    FReply ToggleDraw()
    {
        if (!Is(Mode::Drawing) && CaptureRoot.IsEmpty() && !LastDrawingRoot.IsEmpty())
        {
            CaptureRoot = LastDrawingRoot;
            ThreadId = CaptureRoot;
            LastDrawingRoot.Empty();
        }
        if (Draft->CanDraw()) Change(Is(Mode::Drawing) ? Mode::Bar : Mode::Drawing);
        return FReply::Handled();
    }
    FReply EraseInk()
    {
        Draft->Erase();
        Ink->Invalidate(EInvalidateWidgetReason::Paint);
        return FReply::Handled();
    }

#if PLATFORM_MAC && WITH_DEV_AUTOMATION_TESTS
    friend class FWinkMacFontTest;
    friend class FWinkDrawingTest;
#endif
    static FSlateFontInfo Font(const TCHAR* File, float Pixels)
    {
        const auto Plugin = IPluginManager::Get().FindPlugin(TEXT("Wink"));
        const FString Path = FPaths::Combine(Plugin->GetBaseDir(), TEXT("Resources/Fonts"), File);
        // Slate's point size is rasterized at 96 dpi.
#if PLATFORM_MAC
        // Slate caches pointers into each composite. Keep one per bundled face across sizes and widget lifetimes.
        static FCriticalSection FacesLock;
        FScopeLock Guard(&FacesLock);
        static TMap<FString, TSharedPtr<const FCompositeFont>> Composites;
        if (const auto* Cached = Composites.Find(Path)) return FSlateFontInfo(*Cached, Pixels * .75f);
#endif
        auto Face = MakeShared<FCompositeFont>(NAME_None, Path, EFontHinting::AutoLight, EFontLoadingPolicy::LazyLoad);
#if PLATFORM_MAC
        // Reference fonts already on the Mac. The plugin never stages them with its own faces.
        auto Add = [&Face](const TCHAR* Name, TArray<FInt32Range> Ranges, EFontHinting Hinting = EFontHinting::AutoLight)
        {
            const FString LocalPath = FPaths::Combine(TEXT("/System/Library/Fonts"), Name);
            if (!IFileManager::Get().FileExists(*LocalPath)) return;
            auto& Local = Face->SubTypefaces.AddDefaulted_GetRef();
            Local.Typeface.AppendFont(NAME_None, LocalPath, Hinting, EFontLoadingPolicy::Stream);
            Local.CharacterRanges = MoveTemp(Ranges);
        };
        Add(TEXT("Supplemental/Arial.ttf"), {FInt32Range(0x370, 0x400), FInt32Range(0x1F00, 0x2000)});
        Add(TEXT("Apple Color Emoji.ttc"), {FInt32Range(0x1F000, 0x1FB00)}, EFontHinting::Default);
        const FString UnicodePath(TEXT("/System/Library/Fonts/Supplemental/Arial Unicode.ttf"));
        if (IFileManager::Get().FileExists(*UnicodePath))
        {
            // Slate tries the preferred and default faces first, including existing Greek and emoji mappings.
            Face->FallbackTypeface.Typeface.AppendFont(NAME_None, UnicodePath, EFontHinting::AutoLight, EFontLoadingPolicy::Stream);
        }
        else
        {
            // These ranges are absent from all bundled Wink fonts.
            Add(TEXT("SFArabic.ttf"), {FInt32Range(0x0600, 0x0700), FInt32Range(0x0750, 0x0780), FInt32Range(0x0870, 0x0900)});
            Add(TEXT("SFHebrew.ttf"), {FInt32Range(0x0590, 0x0600)});
            Add(TEXT("Kohinoor.ttc"), {FInt32Range(0x0900, 0x0980)});
            Add(TEXT("AppleSDGothicNeo.ttc"), {FInt32Range(0x1100, 0x1200), FInt32Range(0x3130, 0x3190),
                FInt32Range(0xAC00, 0xD7B0)});
            Add(TEXT("Hiragino Sans GB.ttc"), {FInt32Range(0x3000, 0x3100), FInt32Range(0x3400, 0x4DC0),
                FInt32Range(0x4E00, 0xA000), FInt32Range(0xF900, 0xFB00)});
            Add(TEXT("Menlo.ttc"), {FInt32Range(0x2764, 0x2765), FInt32Range(0xFFFD, 0xFFFE)});
        }
        Composites.Add(Path, Face);
#endif
        return FSlateFontInfo(Face, Pixels * .75f);
    }

    TSharedRef<SWidget> BalanceView(TSharedPtr<SWinkCounter>& Ring, const WinkDraft::Balance& Value)
    {
        return SNew(SOverlay).Visibility(EVisibility::HitTestInvisible)
            .AccessibleText_Lambda([&Value]{
                return FText::FromString(FString(Value.Bytes ? TEXT("Bytes remaining, ") : TEXT("Characters remaining, ")) +
                    FString::FromInt(Value.Left));
            })
            + SOverlay::Slot()[SAssignNew(Ring, SWinkCounter)]
            + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
            [
                SNew(SBox).WidthOverride(26).HeightOverride(22)
                [SNew(SScaleBox).Stretch(EStretch::ScaleToFit).StretchDirection(EStretchDirection::DownOnly)
                [SNew(STextBlock).Font(Font(TEXT("Inter-SemiBold.ttf"),11))
                    .ColorAndOpacity_Lambda([&Value]{ return FSlateColor(Value.Left <= 0 ? Color(220,38,38) : Color(217,119,6)); })
                    .Text_Lambda([&Value]{ return Value.Left > 20 ? FText::GetEmpty() :
                        FText::FromString(FString::FromInt(Value.Left) + (Value.Bytes ? TEXT(" B") : TEXT(""))); })]]
            ];
    }

    bool CanSubmit() const
    {
        return !bQueuedDrawing && CaptureRoot.IsEmpty() && Session.Available && !bSubmitting && !bVoice && (!bPaired || (!bOverBytes && Balance.Left >= 0 &&
            (Picture || MediaKind || (Editor && !Editor->GetText().ToString().TrimStartAndEnd().IsEmpty()))));
    }

    TSharedRef<SWidget> SubmitButton()
    {
        const TCHAR* Label = TEXT("Send or connect");
        return SNew(SBox).WidthOverride_Lambda([this]{ return FOptionalSize(bPaired ? 83.f : 44.f); }).HeightOverride_Lambda([this]{ return FOptionalSize(bPaired ? 36.f : 44.f); })
        [
            SNew(SButton).ButtonStyle(&ButtonStyle).IsFocusable(true).ContentPadding(0)
            .IsEnabled(this,&SWinkDock::CanSubmit).OnClicked(this,&SWinkDock::Submit)
            .ToolTipText(FText::FromString(Label)).AccessibleText(FText::FromString(Label))
            [
                SNew(SOverlay)
                + SOverlay::Slot().HAlign(HAlign_Center).VAlign(VAlign_Center)
                [SNew(SBox).WidthOverride(36).HeightOverride(36).Padding(6).Visibility_Lambda([this]{ return Visible(!bPaired); })
                    [SNew(SBorder).BorderImage(&OfflineRing).Padding(0)[SNew(SImage).Image(Offline.Get())]]]
                + SOverlay::Slot()
                [
                    SNew(SBorder).Padding(10,0,14,0).Visibility_Lambda([this]{ return Visible(bPaired); })
                    .BorderImage_Lambda([this]()->const FSlateBrush*{ return CanSubmit() ? &Primary : &Inactive; })
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,6,0)
                        [SNew(SBox).WidthOverride(18).HeightOverride(18)[SNew(SImage).Image(SendActive.Get())]]
                        + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                        [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-SemiBold.ttf"),14))
                            .Text(FText::FromString(TEXT("Send")))]
                    ]
                ]
            ]
        ];
    }

    TSharedRef<SWidget> Composer()
    {
        const FSlateRoundedBoxBrush Field(SurfaceColor, 8.f, Color(228,223,215), 1.f);
        const FSlateRoundedBoxBrush Focused(SurfaceColor, 8.f, Color(255,61,139), 1.f);
        TextStyle = FCoreStyle::Get().GetWidgetStyle<FEditableTextBoxStyle>("NormalEditableTextBox");
        TextStyle.SetBackgroundImageNormal(Field).SetBackgroundImageHovered(Field).SetBackgroundImageFocused(Focused);
        ReplyStyle = TextStyle;
        const FSlateRoundedBoxBrush ReplyField(SurfaceColor,14.f,Color(228,223,215),1.f);
        const FSlateRoundedBoxBrush ReplyFocus(SurfaceColor,14.f,Color(255,61,139),1.f);
        ReplyStyle.SetBackgroundImageNormal(ReplyField).SetBackgroundImageHovered(ReplyField)
            .SetBackgroundImageFocused(ReplyFocus).SetPadding(FMargin(14,4));
        return SNew(SBox).WidthOverride(440)
        [
            SNew(SBorder).BorderImage(&Card).Padding(20)
            [
                SNew(SVerticalBox)
                + SVerticalBox::Slot().AutoHeight()
                [
                    SNew(SHorizontalBox)
                    + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,9,0)
                    [SNew(SBox).WidthOverride(24).HeightOverride(24)[SNew(SImage).Image_Lambda([this]{
                        return (Picture ? CameraAccent : MediaKind == 1 ? VoiceAccent : MediaKind == 2 ? RecordAccent : ChatAccent).Get(); })]]
                    + SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
                    [
                        SNew(STextBlock).Text_Lambda([this]{ return FText::FromString(
                            !DrawingRoot.IsEmpty() ? TEXT("Reply") : Picture ? TEXT("Capture ready") : MediaKind == 1 ? TEXT("Voice note") :
                            MediaKind == 2 ? TEXT("Recording ready") : TEXT("New instruction")); }).ColorAndOpacity(InkColor)
                        .Font(Font(TEXT("SpaceGrotesk-Bold.ttf"),20))
                    ]
                    + SHorizontalBox::Slot().AutoWidth()
                    [
                        SNew(SBox).Visibility_Lambda([this]{ return Visible(!CaptureAudio.IsEmpty()); })
                        [Action(TEXT("Play voice note"),VoiceAccent.Get(),FOnClicked::CreateSP(this,&SWinkDock::Play,FString(),1,FString()),
                            TAttribute<bool>::CreateLambda([this]{ return Session.Preview && !bViewing; }),36)]
                    ]
                    + SHorizontalBox::Slot().AutoWidth()
                    [
                        SNew(SBox).Visibility_Lambda([this]{ return Visible(Session.Preview && MediaKind != 0); })
                        [Action(TEXT("Play recording"),PlayIcon.Get(),FOnClicked::CreateSP(this,&SWinkDock::Play,FString(),-1,FString()),true,36)]
                    ]
                    + SHorizontalBox::Slot().AutoWidth()
                    [
                        SNew(SBox).WidthOverride(36).HeightOverride(36).Visibility_Lambda([this]{ return Visible(Picture.IsValid()); })
                        .Clipping(EWidgetClipping::ClipToBounds)
                        [
                            SAssignNew(PreviewButton,SButton).ButtonStyle(&ButtonStyle).ContentPadding(0)
                            .AccessibleText(FText::FromString(TEXT("View capture")))
                            .ToolTipText(FText::FromString(TEXT("View capture"))).OnClicked(this,&SWinkDock::ShowPreview,FString())
                            [SNew(SScaleBox).Stretch(EStretch::ScaleToFill)
                                [SNew(SWinkPixels).Image_Lambda([this]{ return FDeferredCleanupSlateBrush::TrySlateBrush(Picture); })]]
                        ]
                    ]
                    + SHorizontalBox::Slot().AutoWidth().Padding(8,0,0,0)
                    [SNew(SBorder).BorderImage(&Surface).Padding(0)
                        [Action(TEXT("Close"), Cross.Get(), FOnClicked::CreateSP(this, &SWinkDock::CloseCard), true, 36)]]
                ]
                + SVerticalBox::Slot().AutoHeight().Padding(0,16,0,8)
                [
                    SNew(SBox).HeightOverride(18).VAlign(VAlign_Center)
                    [SNew(STextBlock).ColorAndOpacity(Color(94,90,86)).Font(Font(TEXT("Inter-Regular.ttf"),13))
                        .Text_Lambda([this]{ return FText::FromString(!bVoice ? TEXT("What should it do?") :
                            bVoiceSaving ? TEXT("Saving recording…") : TEXT("Voice note")); })]
                ]
                + SVerticalBox::Slot().AutoHeight().Padding(0,0,0,16)
                [
                    SNew(SBox).HeightOverride(113).Visibility_Lambda([this]{ return Visible(!bVoice); })
                    [
                        SNew(SOverlay)
                        + SOverlay::Slot()
                        [
                        SAssignNew(Editor, SMultiLineEditableTextBox)
                            .Marshaller(MakeShared<FWinkTextMarshaller>())
                            .AccessibleText(FText::FromString(TEXT("Instruction"))).Style(&TextStyle).AutoWrapText(true)
                        .Padding(FMargin(8,8,50,8)).OnTextChanged(this, &SWinkDock::Count)
                        .IsReadOnly_Lambda([this]{ return bSubmitting || bQueuedDrawing; })
                        .Font(Font(TEXT("Inter-Regular.ttf"),16))
                        .ForegroundColor(InkColor).FocusedForegroundColor(InkColor).BackgroundColor(FLinearColor::White)
                        ]
                        + SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Top).Padding(0,6,10,0)
                        [BalanceView(Counter,Balance)]
                    ]
                ]
                + SVerticalBox::Slot().AutoHeight()
                [
                    SNew(SBox).Padding(0,0,0,16).HeightOverride_Lambda([this]{ return FOptionalSize(CaptureRoot.IsEmpty() ? 120 : 96); })
                    .Visibility_Lambda([this]{ return Visible(bVoice); })
                    [SNew(SBorder).BorderImage(&VoiceField).Padding(15)
                    [
                        SNew(SHorizontalBox)
                        + SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(0,0,12,0)
                        [SAssignNew(Meter,SWinkWaveform)]
                        + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                        [
                            SNew(SVerticalBox)
                            + SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center)
                            [SNew(STextBlock).Font_Lambda([this]{ return Font(TEXT("SpaceGrotesk-Bold.ttf"),CaptureRoot.IsEmpty() ? 32 : 24); }).ColorAndOpacity(Color(200,30,99))
                                .AccessibleText_Lambda([this]{ return RecordingLabel(false); })
                                .Text_Lambda([this]{ return FText::FromString(FString::Printf(TEXT("%d:%02d"), VoiceElapsed()/60,VoiceElapsed()%60)); })]
                            + SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Center).Padding(0,2,0,0)
                            [SNew(STextBlock).Font(Font(TEXT("Inter-Regular.ttf"),13)).ColorAndOpacity(Color(94,90,86))
                                .Text(FText::FromString(TEXT("Maximum 1:00")))]
                        ]]
                    ]
                ]
                + SVerticalBox::Slot().AutoHeight()
                [
                    SNew(STextBlock).ColorAndOpacity(Color(220,38,38))
                    .Visibility_Lambda([this]{ return Visible(bOverBytes || Balance.Left < 0); })
                    .Text_Lambda([this]{ return FText::FromString(bOverBytes ?
                        FString(TEXT("This message exceeds the byte limit.")) : FString::Printf(TEXT("This message exceeds %d characters."), CharacterLimit)); })
                ]
                + SVerticalBox::Slot().AutoHeight()
                [
                    SNew(SHorizontalBox)
                    + SHorizontalBox::Slot().AutoWidth()
                    [
                        SNew(SBorder).Padding(0).BorderImage_Lambda([this]()->const FSlateBrush*{ return bVoice ? &Primary : &Surface; })
                        [
                            Action(TEXT("Voice note"), Mic.Get(), FOnClicked::CreateSP(this,&SWinkDock::ToggleVoice),
                                TAttribute<bool>::CreateLambda([this]{ return CanVoice(); }),44)
                        ]
                    ]
                    + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(6,0)
                    [
                        SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),14))
                        .Visibility_Lambda([this]{ return Visible(bVoice); })
                        .Text_Lambda([this]{ return FText::FromString(bVoiceSaving ? FString(TEXT("Saving…")) :
                            FString(TEXT("Stop"))); })
                    ]
                    + SHorizontalBox::Slot().FillWidth(1).HAlign(HAlign_Right).VAlign(VAlign_Center)
                    [
                    SNew(SBox).WidthOverride(80).HeightOverride(36)[SNew(SBorder).BorderImage(&Outline).Padding(0)[SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(0).HAlign(HAlign_Center).VAlign(VAlign_Center).IsFocusable(false)
                    .IsEnabled_Lambda([this]{ return !bSubmitting; }).OnClicked(this, &SWinkDock::Discard)
                    [SNew(STextBlock).Text(FText::FromString(TEXT("Discard"))).Font(Font(TEXT("Inter-SemiBold.ttf"),14)).ColorAndOpacity(InkColor)]]]
                    ]
                    + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(12,0,0,0)
                    [SubmitButton()]
                ]
                + SVerticalBox::Slot().AutoHeight()
                [
                    SNew(STextBlock).Font(Font(TEXT("Inter-Regular.ttf"),13)).ColorAndOpacity(InkColor)
                    .Visibility_Lambda([this]{ return Visible(!Notice.IsEmpty() && Notice != TEXT("Connected.")); })
                    .Text_Lambda([this]{ return FText::FromString(Notice); })
                ]
            ]
        ];
    }

    int32 CharacterLimit = 280, ByteLimit = 5000;
    void ApplyTextPolicy(const FString& Value);
    WinkDraft::Balance Measure(const FText& Text) const
    {
        const FString& Words = Text.ToString();
        const auto Breaks = FBreakIterator::CreateCharacterBoundaryIterator();
        Breaks->SetStringRef(Words);
        Breaks->ResetToBeginning();
        int Counted = 0;
        while (Breaks->MoveToNext() != INDEX_NONE) ++Counted;
        Breaks->ClearString();
        const int Bytes = FTCHARToUTF8(*Words, Words.Len()).Length();
        return WinkDraft::Remaining(Counted, Bytes, CharacterLimit, ByteLimit);
    }

    void Count(const FText& Text)
    {
        Balance = Measure(Text);
        bOverBytes = Balance.Bytes && Balance.Left < 0;
        if (Counter) Counter->Update(Balance);
    }

    FReply Discard()
    {
        if (!CaptureRoot.IsEmpty()) return Fold();
        if (bSubmitting || !UpdateDrawing(nullptr)) return FReply::Handled();
        AbortVoice(false);
        ClearCard();
        return Fold();
    }

    TSharedRef<SWidget> Account();
    FReply Submit();
    FReply OpenAccount();
    FReply Back();
    FReply Proceed();
    void PresentConfirmation(const FString& Id, const FString& Text, bool Replacing);

    FWinkSession Session;
    int32 LastActive = -1;
    Brush PlayIcon;
    CaptureBrush PreviewImage, ReplyPicture, Picture;
    TSharedPtr<SBox> PreviewLayer;
    TSharedPtr<SButton> PreviewButton, PreviewClose;
    FString ReplyQuestion;
    FReply Play(FString Task, int32 Kind, FString Root);
    // Counts accepted requests for the lifetime of this session, including across relinking.
    uint64 PreviewSerial = 0;
    void HandlePreview(const FString& State, const FString& Id, const FString& Serial = FString());
    FReply MountPreview();
    void ClearThumbnails();
    void LoadThumbnails();
    void ReadThumbnail(const FString& Id, const FString& Serial, bool Success);
    TMap<FString,TWeakPtr<SBox>> ThumbnailSlots;
    TMap<FString,CaptureBrush> Thumbnails;
    FString ThumbnailTask, ThumbnailThread;
    uint64 ThumbnailSerial = 0;
    int32 ThumbnailSize = 0;
    TSharedRef<SWidget> ItemThumbnail(FString Task, int32 Kind, bool Multiple);
    FSlateRoundedBoxBrush TimerPill{Color(255,61,139),8.f}, TimerDot{Color(22,22,29),3.5f};
    FSlateRoundedBoxBrush VoiceField{Color(244,241,236),14.f,Color(255,61,139),1.f};
    TSharedPtr<SWinkWaveform> Meter;
    FSlateRoundedBoxBrush WaveBar{Color(255,65,130),1.5f};
    FReply OpenFiles(FString Task, int32 Kind, FString Root);
    FReply ChooseFile(int32 Kind);
    TSharedRef<SWidget> FileTabs();
    int32 MixedKind = -1, SelectedFile = -1, PendingFile = -1;
    FSlateRoundedBoxBrush FileSelected{FLinearColor(1,1,1,.28f),22.f}, FileIdle{FLinearColor(1,1,1,.08f),22.f};
    FString PreviewTask, PreviewThread;
    bool bViewing = false;
    FReply ShowPreview(FString Root);
    FReply HidePreview();
    void ClearPreview();
    FString AccountAlias, DeviceAlias;
    int64 DeviceRevision = -1, EditingRevision = -1;
    TSharedPtr<SEditableTextBox> AliasBox;
    bool bRenaming = false;
    FReply Rename();

    int32 VoiceElapsed() const { return FMath::Clamp(int32(FPlatformTime::Seconds()-VoiceStarted),0,60); }
    double SavingStarted = 0;
    bool CanVoice() const;
    FReply ToggleVoice();
    bool bVoice = false, bVoiceSaving = false;
    int32 VoiceLevel = 0;
    double VoiceStarted = 0;
    TArray<uint8> VoiceBytes, CaptureAudio;
    bool CanRecord() const;
    FReply BeginVideo();
    FReply StopVideo();
    FReply CancelVideo();
    double VideoStarted = 0;
    struct FVideoFrame;
    TSharedPtr<FVideoFrame, ESPMode::ThreadSafe> VideoFrame;
    void RetireVideoFrame();
    FIntRect VideoView;
    FIntPoint VideoSize = FIntPoint::ZeroValue;
    TArray<uint8> FrameBytes;
    int32 LastVideoRequest = -100;
    bool bVideo = false, bEncoding = false;
    int32 VideoElapsed = 0;
    TSharedPtr<SBox> AccountBox;
    TSharedPtr<SEditableTextBox> Code;
    TArray64<uint8> Attachment;
    TArray<uint8> Recording;
    int32 MediaKind = 0;
    struct FDelivery
    {
        FString Detail;
        bool bUpgrade = false;
    };
    TSharedRef<SWidget> DeliveryRow(const FDelivery& Info);
    struct FMessage
    {
        FString Id, Kind, State, Text, Question, Header, MediaType, About;
        bool bHasVoice = false;
        TArray<FString> Options;
        TSet<int32> Picked, AnswerMarks;
        FDelivery Delivery;
        bool bMultiple = false, bEditable = false, bAttempted = false, bCancelable = false;
    };
    struct FConversation
    {
        FString Id, Instruction, State, Reply, DraftText, Kind, MediaType, FinishedAt;
        // Standalone notes travel with the conversation. A capture or video still owns its accompanying audio.
        TArray<uint8> DraftVoice;
        bool bHasVoice = false;
        bool bEditable = false, bAttempted = false, bCancelable = false, bDelivering = false;
        FDelivery Delivery;
        TArray<FMessage> Messages;
        const FMessage* PendingMessage() const
        {
            return Messages.FindByPredicate([](const FMessage& Item){
                return Item.Kind == TEXT("outgoing") && (Item.State == TEXT("received") ||
                    Item.State == TEXT("pending") || Item.State == TEXT("queued") || !Item.Delivery.Detail.IsEmpty());
            });
        }
        bool Pending() const { return State==TEXT("pending") || State==TEXT("queued"); }
        bool ToSend() const { return Pending() && !bDelivering; }
        bool Settled() const { return !Pending() && State!=TEXT("working") && State!=TEXT("received") && !PendingMessage(); }
        TSet<FString> News() const;
        bool Answered(const FString& Question) const
        {
            if (State == TEXT("failed")) return true;
            const FMessage* Latest = nullptr;
            const FMessage* Prompt = Messages.FindByPredicate([&Question](const FMessage& Item){ return Item.Id == Question; });
            for (const FMessage& Item : Messages)
            {
                if (Item.Kind != TEXT("outgoing")) continue;
                if (Item.Question == Question || (Item.Id > Question && (!Prompt || Prompt->About != Item.Id))) return true;
                if (!Latest || Item.Id > Latest->Id) Latest = &Item;
            }
            if (State != TEXT("cancelled")) return false;
            return !Prompt || !Latest ||
                (Latest->State != TEXT("received") && Latest->State != TEXT("working") && Latest->State != TEXT("pending")) ||
                (!Prompt->About.IsEmpty() && Prompt->About != Latest->Id);
        }
    };
    TArray<FConversation> Conversations;
    TArray<FString> ThreadOrder, FollowIds, NextFollow;
    TMap<FString,TSet<FString>> Resolved;
    FString ResolutionFile, ResolvedChannel, Ticked;
    double TickDeadline = 0;
    bool bAnimateList = false;
    void FadeIn(TSharedRef<SWidget> Widget, float Duration);
    void ReadResolutions();
    void OrderThreads();
    FReply Resolve(FString Id);
    void FinishResolution();
    TSharedRef<SWidget> TickButton(const FConversation& Item,bool InQueue);
    FString MarkCount, InboxCount;
    bool bAggregateBadge = false;
    void ReceiveBadge(const FString& State, const FString& Text);
    static float BadgeExtra(const FString& Value)
    {
        return FMath::Max(0, Value.Len() - 1) * 7.f;
    }
    void UpdateBadge();
    FString Attempt, Comparison, Notice, LastItem;
    bool bReplace = false, bRevoked = false, bReviewed = false;
    bool NeedsReview() const { return !bBlocked && bRevoked && !bReviewed && !bPairing && !bAwaiting && Attempt.IsEmpty(); }
    void ResetChannel();
    FString ThreadId;
    TSharedPtr<SBox> InboxBox;
    Brush InboxShadow;
    void PrepareInboxShadow();
    TWeakPtr<SScrollBox> History;
    FString HistoryRoot, HistoryTail;
    int32 HistoryCount = -1;
    float HistoryHeight = 0;
    bool bAlignHistory = false;
    float HistoryWidth = 0;
    float InboxWidth() const
    {
        const auto Zone = SafeArea();
        if (ThreadId.IsEmpty()) return float(WinkPlacement::InboxWidth(GetCachedGeometry().GetLocalSize().X, Zone));
        return FMath::Clamp(float(GetCachedGeometry().GetLocalSize().X-Zone.Left-Zone.Right)-16.f,280.f,440.f);
    }
    TSharedRef<SWidget> ConnectionPath(bool Tight);
    bool PulseLinks = false;
    bool HasOnlineLink = false;
    double NextMotionCheck = 0;
    void CheckLinkMotion();
    FSlateRoundedBoxBrush PulseDot{Color(22,163,74),2.5f};
    FString InboxNotice() const;
    FString InboxState, InboxAt, InboxReason;
    FString QueueActions;
    void RefreshInbox();
    TSharedRef<SWidget> QueueRow(const FConversation& Item, const FText& Label, TSharedRef<SWidget> Content);
    FReply ToggleQueueActions(FString Id);
    FReply CancelQueueRow(FString Target);
    FReply OpenQueueRow(FString Id);
    float Room() const
    {
        const auto Zone = SafeArea();
        return FMath::Max(0.f,float(GetCachedGeometry().GetLocalSize().Y - Zone.Top - Zone.Bottom));
    }
    TSharedPtr<SMultiLineEditableTextBox> FollowUp;
    TSharedPtr<SWinkCounter> ReplyCounter;
    WinkDraft::Balance ReplyBalance;
    void CountReply(const FText& Value)
    {
        ReplyBalance = Measure(Value);
        if (ReplyCounter) ReplyCounter->Update(ReplyBalance);
    }
    Brush NodeTablet, NodeCloud, NodeMonitor, NodeSpark, NodeDuplex;
    Brush NextIcon, CopyIcon, CopyAccent, CheckAccent;
    Brush Alert, TickIcon, QueueAccent, CheckLight, BackIcon, VoiceAccent, RecordAccent, SendActive, Offline;
    FSlateRoundedBoxBrush Dot{FLinearColor::White, 5.f};
    FSlateRoundedBoxBrush PressedPill{FLinearColor(0,0,0,.10f),18.f};
    FButtonStyle TabStyle;
    FScrollBoxStyle HistoryStyle;

    bool bDetails = false, bInboxDirty = true;
    int32 Filter = 0;
    void RenderInbox();
    FReply SelectFilter(int32 Value);
    FReply SelectThread(FString Id);
    FReply Navigate(int32 Offset);
    FReply CopyReply(FString Text);
    FReply FocusReply();
    double CopiedUntil = 0;
    FReply Details();
    FReply CloseInbox();
    FString Answering, SendingThread, ReplyError;
    bool bChoiceInFlight = false;
    FString ConfirmTarget, ConfirmVerb, PendingTarget, PendingVerb, ActionNotice;
    FString EditTarget, EditText;
    TSharedPtr<SEditableTextBox> EditField;
    FReply ChangePending(FString Target, FString CurrentText);
    FReply SavePending();
    void ClearEdit();
    TSet<FString> Requested;
    FReply Manage(FString Target, FString Verb, bool Confirm);
    TSharedRef<SWidget> TaskControls(const FString& Target, const FString& State, bool Cancelable, bool Attempted, bool Editable, const FString& CurrentText);
    FString CaptureRoot;
    FString MediaRoot;
    TArray<uint8> ReplyBytes, ReplyAudio;
    int32 ReplyKind = -1;
    FReply StartAttachment(int32 Kind, FString Root);
    FReply RemoveAttachment(FString Root);
    void EndAttachment(bool Success, bool bRestoreFocus = true);
    void RestoreReplyAfterAttachment(bool bRestoreFocus);
    TSharedRef<SWidget> AttachmentTools();
    const TArray<uint8>* ReplyNote() const
    {
        for (const auto& Row : Conversations)
            if (Row.Id==ThreadId && !Row.DraftVoice.IsEmpty()) return &Row.DraftVoice;
        return nullptr;
    }
    bool ActiveReply(const FString& Root) const
    {
        return bAccount && bPaired && !bDetails && !Root.IsEmpty() && ThreadId==Root;
    }
    bool HasReplyMedia() const { return (ReplyBytes.Num() && MediaRoot==ThreadId) || ReplyNote(); }
    bool CanRespond() const
    {
        return bPaired && ReplyBalance.Left >= 0 && PendingTarget.IsEmpty() && SendingThread.IsEmpty() && FollowUp && (HasReplyMedia() || !FollowUp->GetText().ToString().TrimStartAndEnd().IsEmpty());
    }
    FReply Respond(FString Root, FString Question, int32 Choice);
    void UpdateConversation(const FString& Type, const FString& State, const FString& Id, const FString& Text,
        const TSharedPtr<FJsonObject>& Event = nullptr);
    FString ChannelID, DeviceID, EchoResult;
    bool bEchoAvailable = false, bEchoBusy = false;
    bool CanEcho() const { return bPaired && bDetails && bAccount && Is(Mode::Writing) && Session.Echo && bEchoAvailable && !bEchoBusy; }
    FReply TestRoundTrip();
    FReply ShowPlans();
    void UpdateEcho(const FString& State, const FString& Stamp);
    double IdentifierCopied[2] = {};
    FReply CopyIdentifier(int32 Index);
    FString SignedAt;
    FString Activity, Light, AgentName, Messages, Media, ResetAt, CheckedAt, BlockedUntil;
    TSharedPtr<SScrollBox> ConnectionScroll;
    TSharedRef<SWidget> ConnectionRows();
    FSlateRoundedBoxBrush SheetBackground{Color(242,242,247),22.f};
    FSlateRoundedBoxBrush SheetGroup{FLinearColor::White,26.f};
    FSlateRoundedBoxBrush SheetRule{Color(229,229,234),0.f};
    FSlateRoundedBoxBrush QuotaTrack{Color(222,239,254),4.f};
    FSlateRoundedBoxBrush QuotaFill{Color(50,152,246),4.f};
    FString Quota(bool& Low) const;
    bool bAwaiting = false;
    bool bUnpairedEvent = false;
    bool bAccount = false, bPaired = false, bBlocked = false, bOutdated = false, bSubmitting = false, bReturnToDraft = false, bPairing = false;

    WinkPlacement::Insets SafeArea() const
    {
        const FGeometry& Geo = GetCachedGeometry();
        FMargin Zone(0.f);
        FSlateApplication::Get().GetSafeZoneSize(Zone, Geo.GetLocalSize());
        // Editor overrides are already local. Standalone Slate returns display pixels.
#if !WITH_EDITOR
        Zone = Zone * (1.f / FMath::Max(Geo.GetAccumulatedLayoutTransform().GetScale(), 0.01f));
#endif
        return {Zone.Left, Zone.Top, Zone.Right, Zone.Bottom};
    }

    FMargin Inset() const
    {
        const FVector2D Size = GetCachedGeometry().GetLocalSize();
        const auto Mark = Position.Center(Size.X, Size.Y, SafeArea());
        const double X = (bDragging ? Pointer.X : Mark.X) - 32.0;
        const double Y = (bDragging ? Pointer.Y : Mark.Y) - 32.0;
        return FMargin(float(FMath::Clamp(X, 0.0, FMath::Max(0.0, Size.X - 64.0))),
            float(FMath::Clamp(Y, 0.0, FMath::Max(0.0, Size.Y - 64.0))), 0.f, 0.f);
    }

    FMargin BarInset() const
    {
        const FVector2D Size = GetCachedGeometry().GetLocalSize();
        const auto At = Position.Bar(Size.X, Size.Y, SafeArea(), Is(Mode::Drawing));
        return FMargin(float(At.Left), float(At.Top), float(At.Right), float(At.Bottom));
    }

    const FLinearColor InkColor = Color(22,22,29), SurfaceColor = Color(244,241,236);
    FSlateRoundedBoxBrush Primary{Color(255,61,139),18.f}, Inactive{Color(230,224,215),18.f};
    FSlateRoundedBoxBrush UserBubble{Color(22,22,29),FVector4(18,18,6,18)};
    FSlateRoundedBoxBrush QuestionEdge{SurfaceColor,FVector4(18,18,18,6),Color(255,61,139),1.f};
    FSlateRoundedBoxBrush OptionEdge{FLinearColor::White,18.f,Color(255,61,139),1.f};
    FSlateRoundedBoxBrush OptionMark{Color(255,224,236),18.f};
    FSlateRoundedBoxBrush OptionBox{FLinearColor::Transparent,5.f,Color(200,30,99),1.5f};
    FSlateRoundedBoxBrush OptionCheck{FLinearColor::Transparent,5.f,InkColor,1.5f};
    FSlateRoundedBoxBrush OptionSaved{FLinearColor::Transparent,5.f,Color(138,16,70),1.5f};
    FSlateRoundedBoxBrush OptionOff{FLinearColor::Transparent,5.f,Color(94,90,86),1.5f};
    FSlateRoundedBoxBrush AgentBubble{SurfaceColor,FVector4(18,18,18,6)};
    FSlateRoundedBoxBrush Skeleton{Color(217,211,202),3.f};
    FSlateRoundedBoxBrush AnswerSurface{SurfaceColor,14.f,Color(228,223,215),1.f};
    FSlateRoundedBoxBrush ResolveRing{FLinearColor::Transparent,16.f,Color(119,115,110),2.f};
    FSlateRoundedBoxBrush SuccessRing{Color(22,163,74),10.f,SurfaceColor,2.f};
    FSlateRoundedBoxBrush FailureRing{Color(255,61,139),10.f,SurfaceColor,2.f};
    FSlateRoundedBoxBrush SavedEdge{FLinearColor::Transparent,18.f,Color(228,223,215),1.f};
    FSlateRoundedBoxBrush QuestionBadge{Color(255,61,139),16.f}, LinkGroup{SurfaceColor,12.f,SurfaceColor,.5f};
    FSlateRoundedBoxBrush Thumb{Color(230,224,215),10.f};
    FSlateRoundedBoxBrush RowSurface{SurfaceColor,14.f,SurfaceColor,.5f};
    FSlateRoundedBoxBrush SelectedTab{InkColor, 18.f}, Tab{SurfaceColor, 18.f}, TabGroup{SurfaceColor,22.f,SurfaceColor,.5f};
    FSlateRoundedBoxBrush DoneBadge{InkColor,16.f}, CloseSurface{SurfaceColor,18.f,SurfaceColor,.5f};
    FSlateRoundedBoxBrush PendingBadge{Color(255,61,139),12.f,FLinearColor::White,2.f};
    FSlateRoundedBoxBrush OfflineRing{FLinearColor::Transparent, 12.f, Color(220,38,38), 2.5f};
    FSlateRoundedBoxBrush Badge{Color(220,38,38), 12.f, FLinearColor::White, 2.f};
    FSlateRoundedBoxBrush Capsule{FLinearColor::White, 36.f, Color(228,223,215), 1.f};
    FSlateRoundedBoxBrush Outline{FLinearColor::White, 18.f, Color(228,223,215), 1.f};
    FSlateRoundedBoxBrush Card{FLinearColor::White, 22.f, Color(228,223,215), 1.f};
    FSlateRoundedBoxBrush Surface{SurfaceColor, 28.f}, Active{InkColor}, Hover{Color(230,224,215), 24.f};
    FButtonStyle ButtonStyle;
    FEditableTextBoxStyle TextStyle, ReplyStyle;
    TSharedPtr<SBox> BarBox, EditorBox, PanelHost;
    TSharedRef<WinkDraft::State> Draft = MakeShared<WinkDraft::State>();
    TSharedPtr<SWinkInk> Ink;
    TSharedPtr<SMultiLineEditableTextBox> Editor;
    TSharedPtr<SWinkCounter> Counter;
    WinkDraft::Balance Balance;
    bool bOverBytes = false;
    WinkPlacement::Position::Layout Form{};
    TSharedPtr<SScaleBox> BarScale;
    Brush Mic, Send, CameraAccent, ChatAccent;
    Brush Right, Left, CloseRight, CloseLeft, Camera, Record, Pencil, Selected, Eraser, Chat, Queue, Cross;
    FVector2D Start = FVector2D::ZeroVector, Pointer = FVector2D::ZeroVector;
    bool bDragging = false, bFailed = false;
    WinkPlacement::Position Position;
};
#endif
