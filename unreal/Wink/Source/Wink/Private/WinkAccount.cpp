#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "Internationalization/Internationalization.h"
#include "Algo/AnyOf.h"
FString SWinkDock::Quota(bool& Low) const
{
    Low = false;
    FDateTime Reset;
    const auto Now = FDateTime::UtcNow();
    if (!FDateTime::ParseIso8601(*ResetAt,Reset) || Reset<=Now || Reset-Now>FTimespan::FromDays(7)) return {};
    int64 Remaining = 0, Limit = 0;
    for (const FString* Bucket : {&Messages,&Media})
    {
        FString UsedText, LimitText;
        if (!Bucket->Split(TEXT("/"),&UsedText,&LimitText) || UsedText.IsEmpty() || LimitText.IsEmpty() ||
            UsedText.Len()>10 || LimitText.Len()>10) return {};
        for (const TCHAR C : UsedText+LimitText) if (C<'0' || C>'9') return {};
        const int64 Used = FCString::Atoi64(*UsedText), Allowed = FCString::Atoi64(*LimitText);
        if (!Allowed || Allowed>MAX_int32 || Used>MAX_int32) return {};
        Remaining += FMath::Max<int64>(0,Allowed-Used);
        Limit += Allowed;
    }
    const int32 Percent = int32(100*Remaining/Limit);
    Low = Percent<=20;
    return Remaining && !Percent ? FString(TEXT("<1%")) : FString::Printf(TEXT("%d%%"),Percent);
}

TSharedRef<SWidget> SWinkDock::Account()
{
    return SNew(SBox).WidthOverride(440)
    [
        SNew(SBorder).BorderImage_Lambda([this]()->const FSlateBrush*{ return bPaired || bBlocked ? &SheetBackground : &Card; }).Padding(20)
        [
            SNew(SVerticalBox)
            + SVerticalBox::Slot().AutoHeight().Padding(TAttribute<FMargin>::CreateLambda([this]{
                return FMargin(0,(bPaired || bBlocked) && Room()>=800 ? 17.f : 0.f,0,0);
            }))
            [
                SNew(SHorizontalBox)
                + SHorizontalBox::Slot().FillWidth(1).HAlign(HAlign_Center)
                [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("SpaceGrotesk-Bold.ttf"),20))
                .Text_Lambda([this]{ return FText::FromString((bPaired || bBlocked) ? TEXT("Wink · Connections") : TEXT("Connect to your computer")); })]
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                [SNew(STextBlock).ColorAndOpacity(Color(94,90,86)).Font(Font(TEXT("Inter-Regular.ttf"),13))
                    .Visibility_Lambda([this]{ return Visible(bPaired); })
                    .Text_Lambda([this]{
                        FDateTime Checked;
                        if (!FDateTime::ParseIso8601(*CheckedAt,Checked)) return FText::GetEmpty();
                        const auto Today = FText::AsDate(FDateTime::UtcNow(),EDateTimeStyle::Short);
                        return Today.EqualTo(FText::AsDate(Checked,EDateTimeStyle::Short)) ?
                            FText::AsTime(Checked,EDateTimeStyle::Short) : FText::FromString(FText::AsDate(Checked,EDateTimeStyle::Medium,FString(),FInternationalization::Get().GetCulture(TEXT("en"))).ToString() + TEXT(" ") + FText::AsTime(Checked,EDateTimeStyle::Short).ToString());
                    })]
            ]
            + SVerticalBox::Slot().AutoHeight().Padding(0,8,0,0)
            [ConnectionRows()]
            + SVerticalBox::Slot().AutoHeight().Padding(0,12)
            [
                SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Regular.ttf"),14))
                .Visibility_Lambda([this]{ return Visible(!bBlocked && (!bPaired || (!Notice.IsEmpty() && Notice != TEXT("Connected.")))); })
                .AutoWrapText(true).Text_Lambda([this]{
                    if (NeedsReview()) return FText::FromString(TEXT("This connection was revoked. Linking another channel will remove this channel’s tasks, unsent drafts and attachments from this app."));
                    if (!Attempt.IsEmpty() && bReplace) return FText::FromString(Comparison);
                    if (!Attempt.IsEmpty()) return FText::FromString(TEXT("Do both devices show ") + Comparison + TEXT("?"));
                    return FText::FromString(Notice.IsEmpty() ? TEXT("Enter the six digits on your computer.") : Notice);
                })
            ]
            + SVerticalBox::Slot().AutoHeight()
            [
                SAssignNew(Code, SEditableTextBox).AccessibleText(FText::FromString(TEXT("Six-digit pairing code"))).Style(&TextStyle).Font(Font(TEXT("Inter-Regular.ttf"),16))
                .Visibility_Lambda([this]{ return Visible(!bBlocked && !NeedsReview() && !bPaired && !bPairing && !bAwaiting); })
                .ForegroundColor(InkColor).FocusedForegroundColor(InkColor).BackgroundColor(FLinearColor::White)
            ]
            + SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Right).Padding(0,16,0,0)
            [
                SNew(SHorizontalBox)
                + SHorizontalBox::Slot().AutoWidth()
                [
                    SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(16,10)).OnClicked(this, &SWinkDock::Back)
                    [SNew(STextBlock).Font(Font(TEXT("Inter-SemiBold.ttf"),14)).ColorAndOpacity(InkColor)
                        .Text_Lambda([this]{ return FText::FromString((bPairing || NeedsReview()) ? TEXT("Cancel") : TEXT("Back")); })]
                ]
                + SHorizontalBox::Slot().AutoWidth()
                [
                    SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(16,10)).OnClicked(this, &SWinkDock::Proceed)
                    .Visibility_Lambda([this]{ return Visible(!bPaired && !bBlocked); })
                    .IsEnabled_Lambda([this]{ return !bPairing || !Attempt.IsEmpty(); })
                    [SNew(STextBlock).Font(Font(TEXT("Inter-SemiBold.ttf"),14)).ColorAndOpacity(InkColor)
                        .Text_Lambda([this]{ if (NeedsReview()) return FText::FromString(TEXT("Continue")); return FText::FromString((bBlocked || bPaired || bAwaiting) ? TEXT("Refresh") :
                            Attempt.IsEmpty() ? TEXT("Connect") : (bReplace ? TEXT("Replace connection") : TEXT("Numbers match"))); })]
                ]
            ]
        ]
    ];
}

FReply SWinkDock::Rename()
{
    if (!bPaired || !bDetails || !Session.Alias || bRenaming || EditingRevision < 0) return FReply::Handled();
    const FString RequestedAlias = AliasBox->GetText().ToString().TrimStartAndEnd();
    bRenaming = Session.Alias(TCHAR_TO_UTF8(*RequestedAlias), EditingRevision) == 1;
    Notice = bRenaming ? TEXT("Saving…") : TEXT("Use a device name of up to 48 characters.");
    return FReply::Handled();
}

FReply SWinkDock::OpenAccount()
{
    if (!Session.Available) return FReply::Handled();
    if (ConnectionScroll) ConnectionScroll->ScrollToStart();
    LastDrawingRoot.Empty();
    bReturnToDraft = Is(Mode::Writing);
    bAccount = true;
    ThreadId.Empty();
    Filter = 0;
    bDetails = false;
    bInboxDirty = true;
    if (bPaired)
    {
        QueueActions.Empty();
        RefreshInbox();
        RenderInbox();
    }
    Change(Mode::Writing);
    if (!bBlocked && !NeedsReview() && !bPaired && !bPairing && !bAwaiting) FSlateApplication::Get().SetKeyboardFocus(Code, EFocusCause::SetDirectly);
    else FSlateApplication::Get().SetKeyboardFocus(SharedThis(this), EFocusCause::SetDirectly);
    return FReply::Handled();
}

FReply SWinkDock::Back()
{
    if (bPaired && (bDetails || !ThreadId.IsEmpty()))
    {
        if (bDetails) bDetails = false;
        else SelectThread(FString());
        if (ThreadId.IsEmpty()) RefreshInbox();
        return FReply::Handled();
    }
    if (!Attempt.IsEmpty())
    {
        Session.Confirm(TCHAR_TO_UTF8(*Attempt), 0);
        bPairing = bAwaiting = bReplace = false;
        Attempt.Empty();
        Comparison.Empty();
    }
    Code->SetText(FText::GetEmpty());
    bReviewed = false;
    ClearEdit();
    ConfirmTarget.Empty(); ConfirmVerb.Empty(); ActionNotice.Empty();
    bAccount = false;
    Notice.Empty();
    if (bReturnToDraft) return Write();
    Change(Mode::Bar);
    FSlateApplication::Get().SetUserFocusToGameViewport(0);
    return FReply::Handled();
}

void SWinkDock::PresentConfirmation(const FString& Id, const FString& Text, bool Replacing)
{
    if (!bAccount || bBlocked || bPaired || !Attempt.IsEmpty() || Text.IsEmpty())
    {
        Session.Confirm(TCHAR_TO_UTF8(*Id),0);
        return;
    }
    bAwaiting = false;
    bPairing = true;
    Attempt = Id;
    bReplace = Replacing;
    Comparison = Text;
    FSlateApplication::Get().SetKeyboardFocus(SharedThis(this),EFocusCause::SetDirectly);
}

FReply SWinkDock::Proceed()
{
    if (!Session.Available || !bAccount) return FReply::Handled();
    if (NeedsReview())
    {
        bReviewed = true;
        Code->SetText(FText::GetEmpty());
        Notice = TEXT("Enter the six digits on your computer.");
        FSlateApplication::Get().SetKeyboardFocus(Code,EFocusCause::SetDirectly);
        return FReply::Handled();
    }
    if (!Attempt.IsEmpty() && !bPaired)
    {
        if (Session.Confirm(TCHAR_TO_UTF8(*Attempt), 1))
        {
            Attempt.Empty();
            Comparison.Empty();
            bAwaiting = !bReplace;
            bReplace = false;
            Notice = TEXT("Connecting…");
        }
    }
    else if (bBlocked || bPaired || bAwaiting)
    {
        Notice = Session.Refresh() ? TEXT("Refreshing…") : TEXT("Refresh unavailable.");
    }
    else if (!bPairing)
    {
        const FString Digits = Code->GetText().ToString();
        if (Digits.Len() != 6 || Algo::AnyOf(Digits, [](TCHAR C){ return C < '0' || C > '9'; }))
        {
            Notice = TEXT("Enter exactly six digits.");
            return FReply::Handled();
        }
        bPairing = Session.Pair(TCHAR_TO_UTF8(*Digits), "Unreal") == 1;
        Code->SetText(FText::GetEmpty());
        if (bPairing) FSlateApplication::Get().SetKeyboardFocus(SharedThis(this), EFocusCause::SetDirectly);
        Notice = bPairing ? TEXT("Connecting…") : TEXT("Could not connect.");
    }
    return FReply::Handled();
}

FReply SWinkDock::Submit()
{
    if (bQueuedDrawing || !CaptureRoot.IsEmpty() || !Session.Available || bSubmitting || bVoice || !Is(Mode::Writing) || bAccount) return FReply::Handled();
    if (!bPaired) return OpenAccount();
    const FString Text = Editor->GetText().ToString();
    if (bOverBytes || Balance.Left < 0 || (!Picture && !MediaKind && Text.TrimStartAndEnd().IsEmpty())) return FReply::Handled();
    if (Picture && Attachment.IsEmpty())
    {
        Notice = TEXT("Capture unavailable or larger than 5 MB.");
        return FReply::Handled();
    }
    if (!DrawingRoot.IsEmpty())
    {
        if (!Picture || !SendingThread.IsEmpty()) return FReply::Handled();
        const int32 Count = int32(Attachment.Num());
        bSubmitting = CaptureAudio.IsEmpty() ?
            Session.ReplyMedia && Session.ReplyMedia(TCHAR_TO_UTF8(*DrawingRoot),TCHAR_TO_UTF8(*Text),TCHAR_TO_UTF8(*DrawingQuestion),
                Attachment.GetData(),Count,0)==1 :
            Session.ReplyCaptureVoice && Session.ReplyCaptureVoice(TCHAR_TO_UTF8(*DrawingRoot),TCHAR_TO_UTF8(*Text),
                TCHAR_TO_UTF8(*DrawingQuestion),Attachment.GetData(),Count,0,CaptureAudio.GetData(),CaptureAudio.Num())==1;
    }
    else if (!CaptureAudio.IsEmpty())
    {
        const auto* Bytes = Picture ? Attachment.GetData() : Recording.GetData();
        const int32 Count = Picture ? int32(Attachment.Num()) : Recording.Num();
        bSubmitting = Session.CaptureVoice && (Picture || MediaKind==2) && Count>0 &&
            Session.CaptureVoice(TCHAR_TO_UTF8(*Text),Bytes,Count,Picture ? 0 : 2,CaptureAudio.GetData(),CaptureAudio.Num())==1;
    }
    else if (MediaKind)
        bSubmitting = Session.Media && Session.Media(TCHAR_TO_UTF8(*Text), Recording.GetData(), Recording.Num(), MediaKind) == 1;
    else
        bSubmitting = Session.Send(TCHAR_TO_UTF8(*Text), Picture ? Attachment.GetData() : nullptr,
            Picture ? int32(Attachment.Num()) : 0) == 1;
    Notice = bSubmitting ? TEXT("Saving…") : TEXT("Could not queue this instruction.");
    return FReply::Handled();
}

void SWinkDock::ResetChannel()
{
    // Drop both cards' editable widgets, including Slate undo state. No draft may cross channels.
    StopPreview();
    CharacterLimit = 280; ByteLimit = 5000; ReplyBalance = {};
    History.Reset(); HistoryRoot.Empty(); HistoryTail.Empty(); HistoryCount = -1;
    bAggregateBadge = false; MarkCount.Empty(); InboxCount.Empty(); CopiedUntil = 0;
    ReplyPicture.Reset();
    for (auto& Row : Conversations) Row.DraftVoice.Empty();
    const bool KeepAccount = bAccount;
    CaptureRoot.Empty();
    EditableInk = {};
    DrawingRoot.Empty(); DrawingQuestion.Empty(); LastDrawingRoot.Empty();
    Drawings.Empty();
    ResumedDrawing.Invalidate();
    bQueuedDrawing = false;
    bArchiveReady = false;
    AbortVoice(false);
    AbortVideo(false);
    bSubmitting = bReturnToDraft = bDetails = bFailed = false;
    bRevoked = bReviewed = bReplace = bAwaiting = bPairing = false;
    ChannelID.Empty(); DeviceID.Empty(); IdentifierCopied[0] = IdentifierCopied[1] = 0;
    bEchoAvailable = bEchoBusy = false; EchoResult.Empty();
    SignedAt.Empty();
    bBlocked = bPaired = false; CheckedAt.Empty(); BlockedUntil.Empty();
    Attempt.Empty(); Comparison.Empty(); Notice.Empty();
    Picture.Reset(); Attachment.Empty(); Recording.Empty(); CaptureAudio.Empty(); MediaKind = 0;
    ReplyBytes.Empty(); ReplyAudio.Empty(); ReplyKind = -1; MediaRoot.Empty();
    AliasBox->SetText(FText::GetEmpty()); Code->SetText(FText::GetEmpty());
    DeviceAlias.Empty(); AccountAlias.Empty(); DeviceRevision = EditingRevision = -1; bRenaming = false;
    Draft->Erase(); Draft->HasPicture = false;
    Editor->SetText(FText::GetEmpty());
    FollowUp.Reset(); ReplyCounter.Reset(); InboxBox->SetContent(SNullWidget::NullWidget);
    Count(FText::GetEmpty());
    EditorBox->SetContent(SNew(SScaleBox).Stretch(EStretch::ScaleToFit).StretchDirection(EStretchDirection::DownOnly)[Composer()]);
    bAccount = KeepAccount;
    SetVisibility(EVisibility::SelfHitTestInvisible);
    Change(KeepAccount ? Mode::Writing : Mode::Folded);
    if (KeepAccount) FSlateApplication::Get().SetKeyboardFocus(SharedThis(this),EFocusCause::SetDirectly);
}

void SWinkDock::ApplyTextPolicy(const FString& Value)
{
    FString Characters, Bytes;
    if (!Value.Split(TEXT("/"), &Characters, &Bytes)) return;
    auto ReadLimit = [](const FString& Part) -> int32
    {
        if (Part.IsEmpty() || Part.Len() > 10 || Part[0] == '0') return 0;
        for (const TCHAR Digit : Part)
            if (Digit < '0' || Digit > '9') return 0;
        const int64 Limit = FCString::Atoi64(*Part);
        return Limit <= MAX_int32 ? int32(Limit) : 0;
    };
    const int32 Chars = ReadLimit(Characters), Octets = ReadLimit(Bytes);
    if (!Chars || !Octets) return;
    CharacterLimit = Chars;
    ByteLimit = Octets;
    Count(Editor->GetText());
    CountReply(FollowUp ? FollowUp->GetText() : FText::GetEmpty());
}

void SWinkDock::ReceiveBadge(const FString& State, const FString& Text)
{
    if (!bPaired || (State != TEXT("asking") && State != TEXT("count")) || Text.IsEmpty() || Text.Len() > 10) return;
    for (const TCHAR Digit : Text)
        if (Digit < '0' || Digit > '9') return;
    bAggregateBadge = true;
    InboxCount = Text == TEXT("0") ? FString() : Text;
    MarkCount = State == TEXT("asking") ? FString(TEXT("?")) : InboxCount;
}

void SWinkDock::UpdateBadge()
{
    // Older clients only provide individual task events.
    if (bBlocked || (bAggregateBadge && bPaired)) return;
    MarkCount.Empty(); InboxCount.Empty();
    if (!bPaired) return;
    int32 Waiting = 0;
    for (const auto& Row : Conversations)
    {
        if (Row.Messages.ContainsByPredicate([&Row](const FMessage& Item)
            { return Item.Kind == TEXT("question") && !Row.Answered(Item.Id); }))
        {
            MarkCount = TEXT("?");
        }
        if (Row.State == TEXT("received") || Row.State == TEXT("pending") ||
            Row.Messages.ContainsByPredicate([](const FMessage& Item)
            {
                return Item.Kind == TEXT("outgoing") && (Item.State == TEXT("received") ||
                    Item.State == TEXT("pending") || Item.State == TEXT("queued"));
            })) ++Waiting;
    }
    if (Waiting) InboxCount = FString::FromInt(Waiting);
    if (MarkCount.IsEmpty()) MarkCount = InboxCount;
}

void SWinkDock::Drain()
{
    bool Changed = false;
    for (int32 I = 0; I < 16; ++I)
    {
        FString Type, State, Id, Text;
        TSharedPtr<FJsonObject> Event;
        if (!Session.Next(Type, State, Id, Text, Event)) break;
        if (Type==TEXT("thumbnail") || (Type==TEXT("error") && State==TEXT("thumbnail")))
        {
            ReadThumbnail(Id,Text,State==TEXT("image"));
            continue;
        }
        if (Type == TEXT("preview") || (Type == TEXT("error") && State == TEXT("preview")))
        {
            HandlePreview(State,Id,Text);
            continue;
        }
        if (Type == TEXT("policy") && State == TEXT("text"))
        {
            if (bPaired) ApplyTextPolicy(Text);
            continue;
        }
        if (Type == TEXT("compatibility"))
        {
            if (State == TEXT("outdated")) bOutdated = true;
            else if (State == TEXT("supported")) bOutdated = false;
            continue;
        }
        if (Type==TEXT("inboxNotice"))
        {
            if (bPaired)
            {
                InboxState = State;
                InboxAt = Id;
                InboxReason = Text;
                bInboxDirty = true;
            }
            continue;
        }
        if (Type == TEXT("signal") && State == TEXT("signed"))
        {
            if (bPaired) SignedAt = Id;
            continue;
        }
        if (Type == TEXT("echo"))
        {
            if (bPaired) UpdateEcho(State,Id);
            continue;
        }
        if (Type == TEXT("identifier"))
        {
            if (bPaired && (State == TEXT("channel") || State == TEXT("device")))
            {
                const int32 Index = State == TEXT("channel") ? 0 : 1;
                if (!Index && ChannelID!=Text) bInboxDirty=true;
                (Index ? DeviceID : ChannelID) = Text;
                IdentifierCopied[Index] = 0;
            }
            continue;
        }
        if (Type == TEXT("badge"))
        {
            ReceiveBadge(State, Text);
            continue;
        }
        Changed = true;
        bInboxDirty = true;
        if (Type == TEXT("reset") || (Type == TEXT("status") && State != TEXT("paired")))
        {
            bEchoAvailable = bEchoBusy = false; EchoResult.Empty();
            ClearThumbnails();
            StopPreview();
            ConfirmVerb.Empty(); ConfirmTarget.Empty();
            // A temporary block hides the channel. The bridge can resume it without a replay.
            if (Type == TEXT("reset") || State != TEXT("blocked"))
            {
                bAggregateBadge = false;
                ApplyTextPolicy(TEXT("280/5000"));
                PendingVerb.Empty(); PendingTarget.Empty();
                ClearEdit();
                Requested.Empty(); ActionNotice.Empty(); Messages.Empty(); Media.Empty(); ResetAt.Empty();
            }
        }
        if (Type == TEXT("status"))
        {
            if (State == TEXT("revoked"))
            {
                bRevoked = true;
                bReviewed = false;
                bAwaiting = false;
                Code->SetText(FText::GetEmpty());
            }
            bUnpairedEvent = State == TEXT("unpaired");
            bBlocked = State == TEXT("blocked");
            if (State != TEXT("paired") && !bBlocked)
            {
                SignedAt.Empty(); ChannelID.Empty(); DeviceID.Empty();
                Light.Empty(); CheckedAt.Empty(); AgentName.Empty(); Activity.Empty();
                IdentifierCopied[0] = IdentifierCopied[1] = 0;
            }
            BlockedUntil = bBlocked ? Text : FString();
            if (bBlocked && ConnectionScroll) ConnectionScroll->ScrollToStart();
            bPaired = State == TEXT("paired");
            bArchiveReady = bPaired && LoadDrawings();
            if (!bArchiveReady && !bBlocked) Drawings.Empty();
            if (bRevoked && !bPaired)
            {
                CaptureAudio.Empty();
                LastDrawingRoot.Empty();
                if (!DrawingRoot.IsEmpty() || ResumedDrawing.IsValid()) ClearCard();
            }
            bPairing = State == TEXT("pairing");
            if (!bPairing) { Attempt.Empty(); Comparison.Empty(); }
            if (bBlocked)
            {
                Code->SetText(FText::GetEmpty());
                if (bAccount) FSlateApplication::Get().SetKeyboardFocus(SharedThis(this),EFocusCause::SetDirectly);
            }
            else if (!bPaired)
            {
                InboxState.Empty(); InboxAt.Empty(); InboxReason.Empty(); QueueActions.Empty();
                DeviceAlias.Empty(); AccountAlias.Empty();
                EditingRevision = DeviceRevision = -1;
                bRenaming = false;
                AliasBox->SetText(FText::GetEmpty());
                Answering.Empty();
                SendingThread.Empty();
                ReplyError.Empty();
                Conversations.Reset();
                LastItem.Empty();
                ThreadId.Empty();
            }
            if (bPaired || (!bUnpairedEvent && !bPairing)) bAwaiting = false;
            if (bUnpairedEvent && bAwaiting) Notice = TEXT("Waiting for your computer. Refresh to check again.");
            else if (bUnpairedEvent) Notice.Empty();
            else if (bPaired) Notice = TEXT("Connected.");
            else if (bPairing) Notice = TEXT("Connecting…");
            else Notice = TEXT("Connection unavailable.");
        }
        else if (Type == TEXT("reset"))
        {
            bOutdated = false;
            InboxState.Empty(); InboxAt.Empty(); InboxReason.Empty(); QueueActions.Empty();
            ThumbnailTask.Empty();
            ResetChannel();
            Answering.Empty();
            SendingThread.Empty();
            ReplyError.Empty();
            Conversations.Reset();
            LastItem.Empty();
            ThreadId.Empty();
            Activity.Empty();
            CheckedAt.Empty();
            Light.Empty();
            AgentName.Empty();
            Messages.Empty();
            Media.Empty();
        }
        else if (bPaired && Type == TEXT("alias"))
        {
            if (State == TEXT("account")) AccountAlias = Text;
            else if (State == TEXT("device") && Id.IsNumeric())
            {
                const bool Replace = EditingRevision < 0 || AliasBox->GetText().ToString() == DeviceAlias || bRenaming;
                DeviceAlias = Text;
                DeviceRevision = FCString::Atoi64(*Id);
                if (Replace)
                {
                    EditingRevision = DeviceRevision;
                    AliasBox->SetText(FText::FromString(Text));
                }
            }
        }
        else if (Type == TEXT("action") && State == TEXT("alias"))
        {
            bRenaming = false;
            Notice = TEXT("Device name saved.");
            EditingRevision = DeviceRevision;
        }
        else if (Type == TEXT("activity")) Activity = State;
        else if (Type == TEXT("light")) { Light = State; AgentName = Text.Left(128); CheckedAt = Id; }
        else if (Type == TEXT("usage"))
        {
            if (ResetAt != Id) { Messages.Empty(); Media.Empty(); ResetAt = Id; }
            if (State == TEXT("messages")) Messages = Text;
            else if (State == TEXT("media")) Media = Text;
            else { Messages.Empty(); Media.Empty(); }
        }
        else if (Type == TEXT("refreshed"))
        {
            if (bPaired) Notice = TEXT("Connected.");
            else if (bAwaiting) Notice = TEXT("Waiting for your computer. Refresh to check again.");
        }
        else if ((Type == TEXT("confirm") || Type == TEXT("replace")) && !Id.IsEmpty())
        {
            PresentConfirmation(Id,Text,Type==TEXT("replace"));
        }
        else if (Type == TEXT("action") && State == TEXT("rewrite") && PendingVerb==State && PendingTarget==Id)
        {
            PendingVerb.Empty(); PendingTarget.Empty();
            ClearEdit();
            ActionNotice = TEXT("Change saved locally.");
        }
        else if (!PendingTarget.IsEmpty() && State == PendingVerb &&
            ((Type == TEXT("action") && State == TEXT("cancel") && Id == PendingTarget) ||
             (Type == TEXT("queued") && State == TEXT("retry") && !Id.IsEmpty() && Id != PendingTarget)))
        {
            Requested.Add(PendingTarget);
            ActionNotice = State == TEXT("cancel") ? TEXT("Cancellation requested.") : TEXT("Retry queued.");
            PendingTarget.Empty();
            PendingVerb.Empty();
        }
        else if (Type == TEXT("queued") && State == TEXT("reply") && !SendingThread.IsEmpty())
        {
            for (auto& Row : Conversations)
            {
                if (Row.Id != SendingThread) continue;
                if (!Row.Messages.ContainsByPredicate([&Id](const FMessage& Message){ return Message.Id == Id; }))
                {
                    FMessage& Pending = Row.Messages.AddDefaulted_GetRef();
                    Pending.Id = Id;
                    Pending.Question = Answering;
                    Pending.Kind = TEXT("outgoing");
                    Pending.State = TEXT("pending");
                }
                if (!bChoiceInFlight) { Row.DraftText.Empty(); Row.DraftVoice.Empty(); }
                if (MediaRoot==SendingThread) { ReplyPicture.Reset(); ReplyBytes.Empty(); ReplyAudio.Empty(); MediaRoot.Empty(); ReplyKind=-1; }
            }
            SendingThread.Empty();
            bChoiceInFlight = false;
            Answering.Empty();
        }
        else if (Type == TEXT("queued") && bSubmitting &&
            (DrawingRoot.IsEmpty() ? State.IsEmpty() : State==TEXT("reply")))
        {
            bSubmitting = false;
            bQueuedDrawing = true;
            if (!UpdateDrawing(nullptr)) continue;
            Notice = TEXT("Queued locally.");
            ClearCard();
            if (Is(Mode::Writing) && !bAccount) Fold();
        }
        else if (Type == TEXT("error"))
        {
            if (!PendingTarget.IsEmpty() && (State == PendingVerb || State == TEXT("busy")))
            {
                PendingTarget.Empty();
                PendingVerb.Empty();
                ActionNotice = TEXT("Could not complete the request. Refresh and check its status.");
            }
            if (State == TEXT("send") || (State==TEXT("reply") && !DrawingRoot.IsEmpty()) || State==TEXT("busy"))
                bSubmitting = false;
            if (State == TEXT("reply"))
            {
                SendingThread.Empty();
                Answering.Empty();
                ReplyError = TEXT("Could not send this reply.");
            }
            if (State == TEXT("pair") || (State == TEXT("busy") && bPairing)) { bPairing = false; bAwaiting = false; Attempt.Empty(); Comparison.Empty(); }
            Notice = TEXT("Could not complete the request.");
            if (State == TEXT("aliasConflict") || State == TEXT("alias") || (State == TEXT("busy") && bRenaming))
            {
                bRenaming = false;
                if (State == TEXT("aliasConflict"))
                {
                    EditingRevision = DeviceRevision;
                    AliasBox->SetText(FText::FromString(DeviceAlias));
                    Notice = TEXT("The device name changed. Review it before saving.");
                    Session.Refresh();
                }
            }
        }
        else if (bPaired && (Type == TEXT("task") || Type == TEXT("reply") || Type == TEXT("entry")))
        {
            UpdateConversation(Type, State, Id, Text, Event);
            Notice = TEXT("Connected.");
        }
    }
    if (Changed) UpdateBadge();
    if (bInboxDirty && bAccount && bPaired) RenderInbox();
    LoadThumbnails();
}

// The client can report a receipt after the reply. Keep both fields for each task.
void SWinkDock::UpdateConversation(const FString& Type, const FString& State, const FString& Id,
    const FString& Text, const TSharedPtr<FJsonObject>& Event)
{
    if (Id.IsEmpty()) return;
    auto Read = [&Event](const FString& Key)
    {
        FString Value;
        if (Event) Event->TryGetStringField(Key, Value);
        return Value;
    };
    auto ReadDelivery = [&Read]() -> FDelivery
    {
        const FString Kind = Read(TEXT("notice"));
        if (Kind == TEXT("waiting")) return {TEXT("On hold · goes when another one ends")};
        if (Kind == TEXT("expired")) return {TEXT("Expired. Delivery unconfirmed.")};
        if (Kind == TEXT("retrying")) return {TEXT("Not sent yet after several attempts · still trying")};
        if (Kind != TEXT("limit")) return {};
        const FString Cap = Read(TEXT("cap"));
        FDateTime When;
        if (!FDateTime::ParseIso8601(*Read(TEXT("retryAt")),When)) return {TEXT("Send limit")};
        const auto Date = FText::AsDateTime(When,TEXT("MMM d"),FString(),FInternationalization::Get().GetCulture(TEXT("en"))).ToString() + TEXT(" ") +
            FText::AsTime(When,EDateTimeStyle::Short).ToString();
        const bool Offer = Read(TEXT("offersUpgrade")) == TEXT("true");
        if (Cap == TEXT("weekly_media")) return {TEXT("Weekly media limit · renews ") + Date, Offer};
        if (Cap == TEXT("weekly_text")) return {TEXT("Weekly text limit · renews ") + Date, Offer};
        if (Cap == TEXT("month")) return {TEXT("Monthly send limit · renews ") + Date, Offer};
        if (Cap == TEXT("recordings")) return {TEXT("Recording limit · renews ") + Date, Offer};
        if (Cap == TEXT("day")) return {TEXT("Daily send limit · retries ") + Date};
        if (Cap == TEXT("files")) return {TEXT("Daily file transfer limit · retries ") + Date};
        if (Cap == TEXT("service_media")) return {TEXT("Wink has paused new attachments for everyone. They return on ") + Date + TEXT(". You can still send text.")};
        if (Cap == TEXT("service_tasks")) return {TEXT("Wink has paused new tasks for everyone. They return on ") + Date + TEXT(". You can continue open ones.")};
        return {TEXT("Send limit · retries ") + Date};
    };
    // A cancellation is a request about the original task. Its receipt never opens a separate conversation.
    if (Type == TEXT("task") && Read(TEXT("kind")) == TEXT("cancellation")) return;
    if (Type == TEXT("task") && State == TEXT("removed"))
    {
        Conversations.RemoveAll([&Id](const FConversation& Item){ return Item.Id == Id; });
        for (auto& Row : Conversations)
            Row.Messages.RemoveAll([&Id](const FMessage& Item){ return Item.Id == Id; });
        bInboxDirty = true;
        return;
    }
    FString Root = Read(TEXT("thread"));
    if (Root.IsEmpty()) Root = Id;
    if (Type == TEXT("reply"))
    {
        // The compatibility event is a summary, not another entry in the conversation.
        for (const auto& Row : Conversations)
            if (Row.Messages.ContainsByPredicate([&Id](const FMessage& Item){ return Item.Id == Id; }))
                Root = Row.Id;
    }
    const int32 Index = Conversations.IndexOfByPredicate([&Root](const FConversation& Item){ return Item.Id == Root; });
    // A summary for a follow-up outside the retained history must not create a phantom root.
    if (Type == TEXT("reply") && Index == INDEX_NONE) return;
    FConversation Row;
    if (Index != INDEX_NONE)
    {
        Row = MoveTemp(Conversations[Index]);
        Conversations.RemoveAt(Index);
    }
    Row.Id = Root;
    int32 Destination = 0;
    if (Type == TEXT("task") && Id == Root)
    {
        if (Index != INDEX_NONE && Row.State == State) Destination = Index;
        Row.Delivery = ReadDelivery();
        Row.Instruction = Text.Left(5000);
        Row.FinishedAt = Read(TEXT("finishedAt"));
        Row.State = State;
        const FString DeliveryActivity = Read(TEXT("deliveryActivity"));
        Row.bDelivering = State==TEXT("pending") &&
            (DeliveryActivity==TEXT("sending") || DeliveryActivity==TEXT("awaitingHost"));
        Row.MediaType = Read(TEXT("media"));
        Row.bHasVoice = Read(TEXT("voice")) == TEXT("true");
        Row.Kind = Read(TEXT("kind"));
        Row.bEditable = Read(TEXT("editable")) == TEXT("true");
        Row.bAttempted = Read(TEXT("attempted")) == TEXT("true");
        Row.bCancelable = Read(TEXT("cancelable")) == TEXT("true");
    }
    else if (Type == TEXT("reply")) Row.Reply = Text.Left(16000);
    else
    {
        FMessage* Existing = Row.Messages.FindByPredicate([&Id](const FMessage& Item){ return Item.Id == Id; });
        FMessage& Message = Existing ? *Existing : Row.Messages.AddDefaulted_GetRef();
        if (Existing && Existing->State == State && Index != INDEX_NONE) Destination = Index;
        if (Type == TEXT("task")) Message.Delivery = ReadDelivery();
        Message.Id = Id;
        Message.State = State;
        Message.MediaType = Read(TEXT("media"));
        Message.bHasVoice = Read(TEXT("voice")) == TEXT("true");
        Message.Kind = Type == TEXT("task") ? TEXT("outgoing") : State;
        Message.Text = Text.Left(16000);
        Message.Question = Read(TEXT("answers"));
        Message.Header = Read(TEXT("header"));
        Message.About = Read(TEXT("about"));
        // Selection hints affect presentation only. Never feed them back to the sender.
        Message.AnswerMarks.Reset();
        const FString ChosenIndex = Read(TEXT("selected"));
        TArray<FString> Marks;
        if (!ChosenIndex.IsEmpty()) Marks.Add(ChosenIndex);
        else Read(TEXT("matched")).ParseIntoArray(Marks,TEXT(","),true);
        for (const FString& Mark : Marks)
            if (Mark.Len()==1 && Mark[0]>='0' && Mark[0]<='7') Message.AnswerMarks.Add(Mark[0]-'0');
        Message.bMultiple = Read(TEXT("multiple")) == TEXT("true");
        Message.bEditable = Read(TEXT("editable")) == TEXT("true");
        Message.bAttempted = Read(TEXT("attempted")) == TEXT("true");
        Message.bCancelable = Read(TEXT("cancelable")) == TEXT("true");
        auto PreviousOptions = MoveTemp(Message.Options);
        Message.Options.Reset();
        const int32 Count = FMath::Clamp(FCString::Atoi(*Read(TEXT("optionCount"))), 0, 8);
        for (int32 I=0; I<Count; ++I) Message.Options.Add(Read(FString::Printf(TEXT("option%d"),I)));
        if (PreviousOptions != Message.Options) Message.Picked.Reset();
        // The client replays outgoing tasks before thread entries. Keep the newest
        // messages by ID so an older question cannot displace the message superseding it.
        if (!Existing && Row.Messages.Num() > 1 && Row.Messages[Row.Messages.Num()-2].Id > Id)
            Row.Messages.Sort([](const FMessage& A, const FMessage& B){ return A.Id < B.Id; });
        if (Row.Messages.Num() > 100) Row.Messages.RemoveAt(0);
    }
    LastItem = Row.Reply.IsEmpty() ? Row.Instruction : Row.Reply;
    Conversations.Insert(MoveTemp(Row),Destination);
    if (Conversations.Num() > 20) Conversations.Pop();
    bInboxDirty = true;
}

FReply SWinkDock::Respond(FString Root, FString Question, int32 Choice)
{
    if (!Session.Available || !Session.Action || !bPaired || ThreadId != Root || !SendingThread.IsEmpty() || !PendingTarget.IsEmpty())
        return FReply::Handled();
    for (auto& Row : Conversations)
    {
        if (Row.Id != Root) continue;
        FString Text = Row.DraftText;
        if (!Question.IsEmpty())
        {
            auto* Prompt = Row.Messages.FindByPredicate([&Question](const FMessage& M){ return M.Id == Question; });
            if (!Prompt || Prompt->Kind != TEXT("question") || Row.Answered(Question)) return FReply::Handled();
            if (Choice >= 0)
            {
                if (!Prompt->Options.IsValidIndex(Choice)) return FReply::Handled();
                if (Prompt->bMultiple)
                {
                    if (!Prompt->Picked.Remove(Choice)) Prompt->Picked.Add(Choice);
                    bInboxDirty = true;
                    return FReply::Handled();
                }
                Text = Prompt->Options[Choice];
            }
            else if (Choice == -2)
            {
                if (!Prompt->bMultiple || Prompt->Picked.IsEmpty()) return FReply::Handled();
                TArray<FString> Words;
                for (int32 I=0; I<Prompt->Options.Num(); ++I)
                    if (Prompt->Picked.Contains(I)) Words.Add(Prompt->Options[I]);
                Text = FString::Join(Words,TEXT(", "));
            }
        }
        const bool WithMedia = HasReplyMedia();
        if (WithMedia && (Choice != -1 || !Session.ReplyMedia)) return FReply::Handled();
        if ((!WithMedia && Text.TrimStartAndEnd().IsEmpty()) || Measure(FText::FromString(Text)).Left < 0) return FReply::Handled();
        const bool Combined = WithMedia && MediaRoot==Root && !ReplyAudio.IsEmpty();
        if (Combined && (!Session.ReplyCaptureVoice || ReplyKind==1)) return FReply::Handled();
        const int32 Accepted = !Row.DraftVoice.IsEmpty() ?
            Session.ReplyMedia(TCHAR_TO_UTF8(*Root),TCHAR_TO_UTF8(*Text),TCHAR_TO_UTF8(*Question),
                Row.DraftVoice.GetData(),Row.DraftVoice.Num(),1) : Combined ?
            Session.ReplyCaptureVoice(TCHAR_TO_UTF8(*Root),TCHAR_TO_UTF8(*Text),TCHAR_TO_UTF8(*Question),
                ReplyBytes.GetData(),ReplyBytes.Num(),ReplyKind,ReplyAudio.GetData(),ReplyAudio.Num()) : WithMedia ?
            Session.ReplyMedia(TCHAR_TO_UTF8(*Root),TCHAR_TO_UTF8(*Text),TCHAR_TO_UTF8(*Question),
                ReplyBytes.GetData(),ReplyBytes.Num(),ReplyKind) :
            Session.Action("reply",TCHAR_TO_UTF8(*Root),TCHAR_TO_UTF8(*Text),TCHAR_TO_UTF8(*Question),FMath::Max(-1,Choice));
        if (Accepted)
        {
            bChoiceInFlight = Choice != -1;
            Answering = Question;
            SendingThread = Root;
            ReplyError.Empty();
        }
        else ReplyError = TEXT("Could not queue this reply.");
        bInboxDirty = true;
        break;
    }
    return FReply::Handled();
}
#endif
