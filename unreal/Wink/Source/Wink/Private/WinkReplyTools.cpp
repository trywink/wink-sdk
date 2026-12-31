#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "Widgets/SWindow.h"

FReply SWinkDock::RemoveAttachment(FString Root)
{
    if (!ActiveReply(Root) || !SendingThread.IsEmpty() || MediaRoot!=ThreadId || ReplyBytes.IsEmpty()) return FReply::Handled();
    ReplyPicture.Reset();
    MediaRoot.Empty();
    ReplyBytes.Empty(); ReplyAudio.Empty();
    ReplyKind = -1;
    bInboxDirty = true;
    return FReply::Handled();
}

TSharedRef<SWidget> SWinkDock::AttachmentTools()
{
    auto Tools = SNew(SHorizontalBox);
    if (!Session.ReplyMedia) return Tools;
    if (HasReplyMedia())
    {
        if (ReplyNote())
        {
            if (Session.ReplyCaptureVoice)
                Tools->AddSlot().AutoWidth()
                    [Action(TEXT("Reply with drawing"),Pencil.Get(),FOnClicked::CreateSP(this,&SWinkDock::StartAttachment,3,ThreadId),SendingThread.IsEmpty(),40)];
            if (Session.Preview)
                Tools->AddSlot().AutoWidth()
                    [Action(TEXT("Play reply voice note"),PlayIcon.Get(),FOnClicked::CreateSP(this,&SWinkDock::Play,FString(),1,ThreadId),true,44)];
            return Tools;
        }
        if (ReplyPicture)
        {
            Tools->AddSlot().AutoWidth().Padding(0,0,8,0)
            [
                SNew(SBox).WidthOverride(36).HeightOverride(36).Clipping(EWidgetClipping::ClipToBounds)
                [
                    SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(0)
                    .AccessibleText(FText::FromString(TEXT("View reply capture")))
                    .OnClicked(this,&SWinkDock::ShowPreview,ThreadId)
                    [SNew(SScaleBox).Stretch(EStretch::ScaleToFill)
                        [SNew(SWinkPixels).Image_Lambda([this,Root=ThreadId]() -> const FSlateBrush*
                        {
                            return ActiveReply(Root) && MediaRoot==Root ? FDeferredCleanupSlateBrush::TrySlateBrush(ReplyPicture) : nullptr;
                        })]]
                ]
            ];
        }
        else if (Session.Preview)
            Tools->AddSlot().AutoWidth().Padding(0,0,8,0)
                [Action(TEXT("Play reply recording"),PlayIcon.Get(),FOnClicked::CreateSP(this,&SWinkDock::Play,FString(),ReplyKind,ThreadId),true,36)];
        if (!ReplyAudio.IsEmpty() && Session.Preview)
            Tools->AddSlot().AutoWidth()
                [Action(TEXT("Play reply voice note"),VoiceAccent.Get(),FOnClicked::CreateSP(this,&SWinkDock::Play,FString(),1,ThreadId),true,36)];
        else if (ReplyAudio.IsEmpty() && Session.ReplyCaptureVoice && Session.VoiceAvailable && Session.VoiceAvailable())
            Tools->AddSlot().AutoWidth()
                [Action(TEXT("Add reply voice note"),Mic.Get(),FOnClicked::CreateSP(this,&SWinkDock::StartAttachment,1,ThreadId),SendingThread.IsEmpty(),36)];
        Tools->AddSlot().FillWidth(1).VAlign(VAlign_Center)
        [
            SNew(STextBlock).Font(Font(TEXT("Inter-Medium.ttf"),14)).ColorAndOpacity(InkColor)
            .OverflowPolicy(ETextOverflowPolicy::Ellipsis).Clipping(EWidgetClipping::ClipToBounds)
            .Text(FText::FromString(ReplyKind==0 ? TEXT("Capture ready") : TEXT("Recording ready")))
        ];
        Tools->AddSlot().AutoWidth()
        [Action(TEXT("Remove attachment"),Cross.Get(),FOnClicked::CreateSP(this,&SWinkDock::RemoveAttachment,ThreadId),SendingThread.IsEmpty(),36)];
        return Tools;
    }
    const auto Add = [&](const TCHAR* Label, const FSlateBrush* Icon, int32 Kind, bool Enabled)
    {
        Tools->AddSlot().AutoWidth().Padding(0,0,4,0)
        [
            SNew(SBorder).BorderImage(Kind == 1 ? &CloseSurface : FCoreStyle::Get().GetBrush("NoBrush")).Padding(0)
            [Action(Label,Icon,FOnClicked::CreateSP(this,&SWinkDock::StartAttachment,Kind,ThreadId),
                Enabled && SendingThread.IsEmpty(),40)]
        ];
    };
    Add(TEXT("Reply with capture"),Camera.Get(),0,true);
    Add(TEXT("Reply with video"),Record.Get(),2,Session.VideoAvailable && Session.VideoAvailable());
    Add(TEXT("Reply with drawing"),Pencil.Get(),3,true);
    if (Session.VoiceAvailable && Session.VoiceAvailable()) Add(TEXT("Reply with voice"),Mic.Get(),1,true);
    return Tools;
}

FReply SWinkDock::StartAttachment(int32 Kind, FString Root)
{
    if (!ActiveReply(Root) || !Session.ReplyMedia || !PendingTarget.IsEmpty() ||
        !SendingThread.IsEmpty() || bSubmitting || bVoice || bVideo || !CaptureRoot.IsEmpty()) return FReply::Handled();
    if (ReplyNote() && (Kind!=3 || !Session.ReplyCaptureVoice)) return FReply::Handled();
    const bool AddingVoice = Kind==1 && MediaRoot==ThreadId && ReplyAudio.IsEmpty() && Session.ReplyCaptureVoice;
    const bool StandaloneVoice = Kind==1 && MediaRoot!=ThreadId;
    if (MediaKind || Picture || Draft->Points || (!MediaRoot.IsEmpty() && !AddingVoice && !StandaloneVoice) || !Editor->GetText().IsEmpty())
    {
        ReplyError = TEXT("Finish or discard the other draft first.");
        bInboxDirty = true;
        return FReply::Handled();
    }
    ReplyError.Empty();
    Notice.Empty();
    LastDrawingRoot.Empty();
    CaptureRoot = ThreadId;
    bAccount = false;
    if (Kind==1)
    {
        Write();
        ToggleVoice();
        if (!bVoice) EndAttachment(false);
    }
    else
    {
        Change(Mode::Bar);
        if (Kind==3) ToggleDraw();
        else if (Kind==2) { StartVideo(); if (!Is(Mode::Choosing)) EndAttachment(false); }
        else { Take(); if (!Is(Mode::Choosing)) EndAttachment(false); }
    }
    return FReply::Handled();
}

void SWinkDock::EndAttachment(bool Success, bool bRestoreFocus)
{
    if (CaptureRoot.IsEmpty()) return;
    if (Success && bPaired && ThreadId==CaptureRoot && MediaKind==1)
    {
        if (MediaRoot==CaptureRoot) ReplyAudio = MoveTemp(Recording);
        else if (auto* Row = Conversations.FindByPredicate([this](const FConversation& Item){ return Item.Id==CaptureRoot; }))
            Row->DraftVoice = MoveTemp(Recording);
        else ReplyError = TEXT("Attachment not added.");
    }
    else if (Success && bPaired && ThreadId == CaptureRoot && (MediaKind || Attachment.Num()))
    {
        ReplyKind = MediaKind;
        ReplyPicture = Picture;
        MediaRoot = CaptureRoot;
        if (MediaKind) ReplyBytes = MoveTemp(Recording);
        else ReplyBytes.Append(Attachment.GetData(),int32(Attachment.Num()));
    }
    else ReplyError = TEXT("Attachment not added.");
    RestoreReplyAfterAttachment(bRestoreFocus);
}

void SWinkDock::RestoreReplyAfterAttachment(bool bRestoreFocus)
{
    CaptureRoot.Empty();
    Attachment.Empty();
    Picture.Reset();
    Draft->HasPicture = false;
    Draft->Erase();
    Ink->Invalidate(EInvalidateWidgetReason::Paint);
    Recording.Empty();
    MediaKind = 0;
    bAccount = true;
    bInboxDirty = true;
    Change(Mode::Writing);
    if (!bRestoreFocus || !FSlateApplication::IsInitialized()) return;
    auto& App = FSlateApplication::Get();
    const auto Window = App.FindWidgetWindow(SharedThis(this));
    if (App.IsActive() && Window && Window->IsActive() && !Window->IsWindowMinimized() &&
        !App.IsWindowInDestroyQueue(Window.ToSharedRef()))
        App.SetKeyboardFocus(SharedThis(this), EFocusCause::SetDirectly);
}
#endif
