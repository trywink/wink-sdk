#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"

namespace
{
    // One instance per displayed image. Switching files or reopening the viewer resets the gesture state.
    class SWinkPicture final : public SCompoundWidget
    {
    public:
        SLATE_BEGIN_ARGS(SWinkPicture) {}
            SLATE_ATTRIBUTE(const FSlateBrush*, Image)
            SLATE_EVENT(FOnClicked, OnDismiss)
        SLATE_END_ARGS()

        void Construct(const FArguments& Args)
        {
            Dismiss = Args._OnDismiss;
            SetVisibility(EVisibility::Visible);
            SetClipping(EWidgetClipping::ClipToBounds);
            ChildSlot
            [
                SAssignNew(Body, SScaleBox).Stretch(EStretch::ScaleToFit).StretchDirection(EStretchDirection::DownOnly)
                [SAssignNew(Picture, SWinkPixels).Image(Args._Image)]
            ];
            Body->SetRenderTransformPivot(FVector2D(.5,.5));
        }

        FReply OnMouseButtonDown(const FGeometry& Geo, const FPointerEvent& Event) override
        {
            if (!OnImage(Event)) return FReply::Unhandled();
            if (Event.GetEffectingButton()!=EKeys::LeftMouseButton || bDragging) return FReply::Handled();
            Start = Geo.AbsoluteToLocal(Event.GetScreenSpacePosition());
            Origin = Offset;
            bDragging = true;
            return FReply::Handled().CaptureMouse(SharedThis(this));
        }

        FReply OnMouseButtonDoubleClick(const FGeometry& Geo, const FPointerEvent& Event) override
        {
            if (!OnImage(Event) || Event.GetEffectingButton()!=EKeys::LeftMouseButton) return FReply::Unhandled();
            SetZoom(Scale>1.f ? 1.f : 2.5f);
            return OnMouseButtonDown(Geo, Event);
        }

        FReply OnMouseWheel(const FGeometry&, const FPointerEvent& Event) override
        {
            if (!bDragging) SetZoom(Scale*FMath::Pow(1.2f,FMath::Clamp(Event.GetWheelDelta(),-10.f,10.f)));
            return FReply::Handled();
        }

        FReply OnTouchGesture(const FGeometry&, const FPointerEvent& Event) override
        {
            if (Event.GetGestureType()!=EGestureEvent::Magnify) return FReply::Unhandled();
            if (!bDragging) SetZoom(Scale*(1.f+Event.GetGestureDelta().X));
            return FReply::Handled();
        }

        FReply OnMouseMove(const FGeometry& Geo, const FPointerEvent& Event) override
        {
            if (!Owns(Event)) return FReply::Unhandled();
            const auto Delta = Geo.AbsoluteToLocal(Event.GetScreenSpacePosition()) - Start;
            Offset = Scale>1.f ? Origin+Delta : FVector2D(0.,Delta.Y>=12. ? Delta.Y : 0.);
            Apply();
            return FReply::Handled();
        }

        FReply OnMouseButtonUp(const FGeometry& Geo, const FPointerEvent& Event) override
        {
            if (Event.GetEffectingButton()!=EKeys::LeftMouseButton || !Owns(Event)) return FReply::Unhandled();
            OnMouseMove(Geo,Event);
            bDragging = false;
            if (Scale==1.f && Offset.Y>120. && Dismiss.IsBound()) return Dismiss.Execute().ReleaseMouseCapture();
            if (Scale==1.f) SetZoom(1.f);
            return FReply::Handled().ReleaseMouseCapture();
        }

        void OnMouseCaptureLost(const FCaptureLostEvent& Event) override
        {
            if (bDragging)
            {
                bDragging = false;
                Offset = Origin;
                Apply();
            }
            SCompoundWidget::OnMouseCaptureLost(Event);
        }

    private:
        bool OnImage(const FPointerEvent& Event) const
        {
            return Scale>1.f || Picture->GetCachedGeometry().IsUnderLocation(Event.GetScreenSpacePosition());
        }

        bool Owns(const FPointerEvent& Event) const
        {
            return bDragging && HasMouseCaptureByUser(Event.GetUserIndex(),Event.GetPointerIndex());
        }

        void SetZoom(float Next)
        {
            if (!FMath::IsFinite(Next)) return;
            Scale = FMath::Clamp(Next,1.f,5.f);
            if (Scale==1.f) Offset = FVector2D::ZeroVector;
            Apply();
        }

        void Apply()
        {
            Body->SetRenderTransform(FSlateRenderTransform(FScale2f(Scale),FVector2f(Offset)));
        }

        FOnClicked Dismiss;
        TSharedPtr<SScaleBox> Body;
        TSharedPtr<SWinkPixels> Picture;
        FVector2D Start = FVector2D::ZeroVector, Origin = FVector2D::ZeroVector, Offset = FVector2D::ZeroVector;
        float Scale = 1.f;
        bool bDragging = false;
    };
}

FReply SWinkDock::ShowPreview(FString Root)
{
    if (!Is(Mode::Writing) || PreviewImage || bViewing || bSubmitting || !SendingThread.IsEmpty() ||
        (Root.IsEmpty() ? bAccount : !ActiveReply(Root) || MediaRoot!=Root || ReplyBytes.IsEmpty())) return FReply::Handled();
    PreviewImage = bAccount ? ReplyPicture : Picture;
    if (!PreviewImage) return FReply::Handled();
    return MountPreview();
}

void SWinkDock::ClearThumbnails()
{
    Thumbnails.Reset();
    ThumbnailThread.Empty();
}

void SWinkDock::LoadThumbnails()
{
    if (!Session.Thumbnail || !Session.ThumbnailRead) return;
    if (!bPaired || !bAccount || bDetails || ThreadId.IsEmpty() || !FSlateApplication::Get().IsActive())
    {
        ClearThumbnails();
        return;
    }
    if (!ThumbnailTask.IsEmpty() || PreviewImage || MixedKind>=0 || bViewing) return;
    const auto Scroll = History.Pin();
    if (!Scroll) return;
    const auto Clip = Scroll->GetCachedGeometry().GetRenderBoundingRect();
    for (auto It=ThumbnailSlots.CreateIterator();It;++It)
    {
        const auto SlotBox = It.Value().Pin();
        if (!SlotBox) { It.RemoveCurrent(); continue; }
        if (Thumbnails.Contains(It.Key())) continue;
        const auto Bounds = SlotBox->GetCachedGeometry().GetRenderBoundingRect();
        if (Bounds.Right<=Bounds.Left || Bounds.Bottom<=Clip.Top || Bounds.Top>=Clip.Bottom ||
            Bounds.Right<=Clip.Left || Bounds.Left>=Clip.Right) continue;
        const int32 Size = FMath::Clamp(FMath::RoundToInt(Bounds.Right-Bounds.Left),56,224);
        if (Session.Thumbnail(TCHAR_TO_UTF8(*It.Key()),Size)==1)
        {
            ThumbnailTask = It.Key();
            ThumbnailThread = ThreadId;
            ThumbnailSize = Size;
            ++ThumbnailSerial;
        }
        break;
    }
}

void SWinkDock::ReadThumbnail(const FString& Id, const FString& Serial, bool Success)
{
    if (ThumbnailTask.IsEmpty() || Id!=ThumbnailTask || Serial!=LexToString(ThumbnailSerial)) return;
    ThumbnailTask.Empty();
    const int32 Side = ThumbnailSize;
    TArray<uint8> Bytes;
    Bytes.SetNumUninitialized(Side*Side*4);
    const bool Loaded = Success && Session.ThumbnailRead &&
        Session.ThumbnailRead(Bytes.GetData(),Bytes.Num())==Bytes.Num();
    if (ThreadId.IsEmpty() || ThumbnailThread!=ThreadId || !bAccount || !bPaired || bDetails ||
        !FSlateApplication::Get().IsActive()) return;
    auto& BrushEntry = Thumbnails.FindOrAdd(Id);
    if (!Loaded) return;
    // The bridge uses bottom-up RGBA. Slate textures expect top-down BGRA.
    TArray<uint8> Pixels;
    Pixels.SetNumUninitialized(Bytes.Num());
    for (int32 Y=0;Y<Side;++Y)
        for (int32 X=0;X<Side;++X)
        {
            const int32 From = 4*((Side-1-Y)*Side+X);
            const int32 To = 4*(Y*Side+X);
            Pixels[To] = Bytes[From+2];
            Pixels[To+1] = Bytes[From+1];
            Pixels[To+2] = Bytes[From];
            const float Radius = Side*10.f/56.f;
            const float DX = FMath::Max(0.f,Radius-FMath::Min(X+.5f,Side-X-.5f));
            const float DY = FMath::Max(0.f,Radius-FMath::Min(Y+.5f,Side-Y-.5f));
            Pixels[To+3] = uint8(Bytes[From+3]*FMath::Clamp(Radius+.5f-FMath::Sqrt(DX*DX+DY*DY),0.f,1.f));
        }
    BrushEntry = ScreenshotBrush(Side,Side,Pixels);
    if (auto* Widget = ThumbnailSlots.Find(Id))
        if (auto Box = Widget->Pin()) Box->Invalidate(EInvalidateWidgetReason::Paint);
}

TSharedRef<SWidget> SWinkDock::ItemThumbnail(FString Task, int32 Kind, bool Multiple)
{
    TSharedPtr<SWidget> Glyph;
    if (Kind==1)
    {
        auto Wave = SNew(SHorizontalBox);
        for (const float Level : {.35f,.8f,.5f,1.f,.65f,.3f})
            Wave->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(1.5f,0)
                [SNew(SBox).WidthOverride(3).HeightOverride(6+16*Level)[SNew(SBorder).BorderImage(&WaveBar).Padding(0)]];
        Glyph = Wave;
    }
    else if (Kind==2)
        Glyph = SNew(SBox).WidthOverride(18).HeightOverride(18)[SNew(SImage).Image(PlayIcon.Get())];
    else
    {
        auto Placeholder = SNew(SVerticalBox);
        for (int32 Length : {40,28})
            Placeholder->AddSlot().AutoHeight().HAlign(HAlign_Left).Padding(0,3)
                [SNew(SBox).WidthOverride(Length).HeightOverride(6)[SNew(SBorder).BorderImage(&Skeleton).Padding(0)]];
        auto SlotBox = SNew(SBox).WidthOverride(56).HeightOverride(56)
        [
            SNew(SOverlay)
            + SOverlay::Slot().Padding(8,7,0,0)[Placeholder]
            + SOverlay::Slot()[SNew(SWinkPixels).Image_Lambda([this,Task]()->const FSlateBrush*{
                const auto* Image = Thumbnails.Find(Task);
                return Image && *Image ? FDeferredCleanupSlateBrush::TrySlateBrush(*Image) : nullptr;
            })]
        ];
        ThumbnailSlots.Add(Task,SlotBox);
        Glyph = SlotBox;
    }
    const auto Label = FText::FromString(Multiple ? TEXT("View attachments") : Kind ? TEXT("Play attachment") : TEXT("View attachment"));
    return SNew(SBox).WidthOverride(56).HeightOverride(56)
        [SNew(SBorder).BorderImage(&Thumb).Padding(0)
            [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(0).HAlign(HAlign_Center).VAlign(VAlign_Center)
                .AccessibleText(Label).ToolTipText(Label)
                .OnClicked(this,Multiple ? &SWinkDock::OpenFiles : &SWinkDock::Play,Task,Kind,ThreadId)
                [Glyph.ToSharedRef()]]];
}

FReply SWinkDock::OpenFiles(FString Task, int32 Kind, FString Root)
{
    if (!Is(Mode::Writing) || !ActiveReply(Root) || bViewing ||
        PreviewImage || bSubmitting || !SendingThread.IsEmpty() || bVoice || bVideo || !Session.Preview ||
        (Kind!=0 && Kind!=2)) return FReply::Handled();
    PreviewTask = Task;
    PreviewThread = ThreadId;
    MixedKind = Kind;
    return ChooseFile(Kind);
}

FReply SWinkDock::ChooseFile(int32 Kind)
{
    if (MixedKind<0 || (Kind!=MixedKind && Kind!=1) || !bPaired || PreviewThread!=ThreadId ||
        !bAccount || !Is(Mode::Writing) || PendingFile!=-1) return FReply::Handled();
    if (bViewing)
    {
        if (SelectedFile!=Kind && SelectedFile!=0 && Session.PreviewClose && Session.PreviewClose()==1)
            PendingFile = Kind;
        return FReply::Handled();
    }
    if (PreviewImage && Kind==0) return FReply::Handled();
    PreviewImage.Reset();
    SelectedFile = Kind;
    MountPreview();
    return Play(PreviewTask,Kind,PreviewThread);
}

TSharedRef<SWidget> SWinkDock::FileTabs()
{
    auto Tabs = SNew(SHorizontalBox);
    if (MixedKind<0) return Tabs;
    for (const int32 Kind : {MixedKind,1})
    {
        const FString Name = Kind==0 ? TEXT("Capture") : Kind==2 ? TEXT("Video") : TEXT("Voice note");
        Tabs->AddSlot().AutoWidth().Padding(0,0,8,0)
        [
            SNew(SBox).HeightOverride(44)
            [
                SNew(SBorder).BorderImage(Kind==SelectedFile ? &FileSelected : &FileIdle).Padding(0)
                [
                    SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(12,0)).VAlign(VAlign_Center)
                    .AccessibleText(FText::FromString(Name + (Kind==SelectedFile ? TEXT(", selected") : TEXT("")) +
                        (Kind==1 ? TEXT(", 2 / 2") : TEXT(", 1 / 2"))))
                    .OnClicked(this,&SWinkDock::ChooseFile,Kind)
                    [SNew(STextBlock).Font(Font(TEXT("Inter-SemiBold.ttf"),15)).ColorAndOpacity(FLinearColor::White)
                        .Text(FText::FromString(Name))]
                ]
            ]
        ];
    }
    return Tabs;
}

FReply SWinkDock::MountPreview()
{
    const auto Dismiss = FText::FromString(MixedKind<0 ? TEXT("Close capture preview") : TEXT("Close attachments"));
    TSharedRef<SWidget> Content = SNullWidget::NullWidget;
    if (PreviewImage)
    {
        Content = SNew(SWinkPicture)
            .AccessibleText(FText::FromString(TEXT("Capture")))
            .Image_Lambda([this]{ return FDeferredCleanupSlateBrush::TrySlateBrush(PreviewImage); })
            .OnDismiss(this,&SWinkDock::HidePreview);
    }
    PreviewLayer->SetContent(
        SNew(SOverlay)
        + SOverlay::Slot()
        [
            SNew(SButton).ButtonStyle(&ButtonStyle).IsFocusable(false).ContentPadding(0)
            .OnClicked(this,&SWinkDock::HidePreview).AccessibleText(Dismiss)
            [
                SNew(SBorder).BorderImage(FCoreStyle::Get().GetBrush("WhiteBrush"))
                .BorderBackgroundColor(FLinearColor(0,0,0,.92f)).Padding(16)
                [Content]
            ]
        ]
        + SOverlay::Slot().HAlign(HAlign_Left).VAlign(VAlign_Top).Padding(16,12,68,0)[FileTabs()]
        + SOverlay::Slot().HAlign(HAlign_Right).VAlign(VAlign_Top).Padding(16)
        [
            SNew(SBox).WidthOverride(40).HeightOverride(40)
            [
                SNew(SBorder).BorderImage(&Surface).Padding(0)
                [
                    SAssignNew(PreviewClose,SButton).ButtonStyle(&ButtonStyle).ContentPadding(10)
                    .AccessibleText(Dismiss).ToolTipText(Dismiss).OnClicked(this,&SWinkDock::HidePreview)
                    [SNew(SImage).Image(Cross.Get())]
                ]
            ]
        ]);
    PanelHost->SetVisibility(EVisibility::Collapsed);
    PreviewLayer->SetVisibility(EVisibility::Visible);
    FSlateApplication::Get().SetKeyboardFocus(PreviewClose,EFocusCause::SetDirectly);
    return FReply::Handled();
}

void SWinkDock::StopPreview()
{
    if (bViewing && Session.PreviewClose) Session.PreviewClose();
    bViewing = false;
    PreviewTask.Empty();
    PreviewThread.Empty();
    if (PreviewImage || MixedKind>=0)
    {
        ClearPreview();
        PanelHost->SetVisibility(Is(Mode::Writing) ? EVisibility::SelfHitTestInvisible : EVisibility::Collapsed);
    }
}

void SWinkDock::ClearPreview()
{
    MixedKind = SelectedFile = PendingFile = -1;
    PreviewLayer->SetVisibility(EVisibility::Collapsed);
    PreviewLayer->SetContent(SNullWidget::NullWidget);
    PreviewClose.Reset();
    PreviewImage.Reset();
}

FReply SWinkDock::HidePreview()
{
    if (!PreviewImage && MixedKind<0) return FReply::Handled();
    if (bViewing && MixedKind>=0)
    {
        if (SelectedFile==0) { StopPreview(); return FReply::Handled(); }
        if (PendingFile!=-1 || (Session.PreviewClose && Session.PreviewClose()==1)) PendingFile=-2;
        return FReply::Handled();
    }
    ClearPreview();
    PanelHost->SetVisibility(EVisibility::SelfHitTestInvisible);
    if (!bAccount) FSlateApplication::Get().SetKeyboardFocus(Editor,EFocusCause::SetDirectly);
    else if (FollowUp) FSlateApplication::Get().SetKeyboardFocus(FollowUp,EFocusCause::SetDirectly);
    else FSlateApplication::Get().SetKeyboardFocus(SharedThis(this),EFocusCause::SetDirectly);
    return FReply::Handled();
}

FReply SWinkDock::Play(FString Task, int32 Kind, FString Root)
{
    if (!Is(Mode::Writing) || PreviewImage || bViewing || !Session.Preview || !bPaired ||
        bSubmitting || !SendingThread.IsEmpty() || bVoice || bVideo) return FReply::Handled();
    if (Root.IsEmpty() ? bAccount : !ActiveReply(Root)) return FReply::Handled();
    const TArray<uint8>* Data = nullptr;
    if (Task.IsEmpty())
    {
        if (const auto* Note = bAccount && Kind==1 ? ReplyNote() : nullptr) Data = Note;
        else if (bAccount)
        {
            if (MediaRoot!=ThreadId || ReplyBytes.IsEmpty()) return FReply::Handled();
            if (Kind==1) Data = &ReplyAudio;
            else if (Kind==ReplyKind) Data = &ReplyBytes;
            else return FReply::Handled();
        }
        else if (Kind==1 && !CaptureAudio.IsEmpty()) Data = &CaptureAudio;
        else
        {
            Data = &Recording;
            Kind = MediaKind;
        }
        if (Data->IsEmpty() || Kind < 1) return FReply::Handled();
    }
    else if (!bAccount || ThreadId.IsEmpty()) return FReply::Handled();
    PreviewTask = Task;
    PreviewThread = bAccount ? ThreadId : FString();
    bViewing = true;
    if (!Session.Preview(TCHAR_TO_UTF8(*Task),Data ? Data->GetData() : nullptr,Data ? Data->Num() : 0,Kind))
        HandlePreview(TEXT("preview"),Task);
    else ++PreviewSerial;
    return FReply::Handled();
}

void SWinkDock::HandlePreview(const FString& State, const FString& Id, const FString& Serial)
{
    // Legacy clients omit the serial. A late callback must never end a newer preview.
    if (!Serial.IsEmpty() && Serial != LexToString(PreviewSerial)) return;
    if (!bViewing || State == TEXT("opened") || State == TEXT("playing")) return;
    bViewing = false;
    const bool Current = Is(Mode::Writing) && bPaired && !PreviewImage &&
        (bAccount ? !ThreadId.IsEmpty() && ThreadId == PreviewThread : PreviewThread.IsEmpty());
    if (State == TEXT("image") && Session.Image)
    {
        const int32 Needed = Session.Image(nullptr,0);
        if (Needed < 0 && Needed >= -5000000)
        {
            TArray<uint8> Encoded;
            Encoded.SetNumUninitialized(-Needed);
            if (Session.Image(Encoded.GetData(),Encoded.Num()) == Encoded.Num() && Current && Id == PreviewTask)
            {
                auto& Module = FModuleManager::LoadModuleChecked<IImageWrapperModule>("ImageWrapper");
                auto Png = Module.CreateImageWrapper(EImageFormat::PNG);
                TArray64<uint8> Pixels;
                if (Png && Png->SetCompressed(Encoded.GetData(),Encoded.Num()) &&
                    WinkDraft::Fits(Png->GetWidth(),Png->GetHeight()) && Png->GetRaw(ERGBFormat::BGRA,8,Pixels) &&
                    Pixels.Num() == Png->GetWidth()*Png->GetHeight()*4)
                {
                    TArray<uint8> Bytes;
                    Bytes.Append(Pixels.GetData(),int32(Pixels.Num()));
                    PreviewImage = ScreenshotBrush(Png->GetWidth(),Png->GetHeight(),Bytes);
                    if (PreviewImage) { MountPreview(); return; }
                }
            }
        }
    }
    if (MixedKind>=0)
    {
        const int32 NextFile = PendingFile;
        PendingFile = -1;
        if (Current && State==TEXT("closed") && NextFile!=-2)
        {
            if (NextFile>=0) ChooseFile(NextFile);
            else if (PreviewClose) FSlateApplication::Get().SetKeyboardFocus(PreviewClose,EFocusCause::SetDirectly);
            return;
        }
        StopPreview();
    }
    if (!Current) return;
    if (State != TEXT("closed"))
    {
        if (bAccount) { ReplyError = TEXT("Attachment unavailable."); bInboxDirty = true; }
        else Notice = TEXT("Recording unavailable.");
    }
    if (bAccount && FollowUp) FSlateApplication::Get().SetKeyboardFocus(FollowUp,EFocusCause::SetDirectly);
    else if (!bAccount) FSlateApplication::Get().SetKeyboardFocus(Editor,EFocusCause::SetDirectly);
}
#endif
