#include "SWinkDock.h"

#if WINK_DEVELOPMENT
void SWinkDock::ClearEdit()
{
    EditText.Empty();
    EditTarget.Empty();
    EditField.Reset();
}

FReply SWinkDock::ChangePending(FString Target, FString CurrentText)
{
    if (!PendingTarget.IsEmpty() || !SendingThread.IsEmpty()) return FReply::Handled();
    if (ThreadId.IsEmpty() && QueueActions==Target && !Target.IsEmpty()) SelectThread(Target);
    ClearEdit();
    ActionNotice.Empty();
    EditTarget = MoveTemp(Target);
    EditText = MoveTemp(CurrentText);
    bInboxDirty = true;
    return FReply::Handled();
}

FReply SWinkDock::SavePending()
{
    if (!Session.Action || !bPaired || ThreadId.IsEmpty() || EditTarget.IsEmpty() || !PendingTarget.IsEmpty() ||
        !SendingThread.IsEmpty() || EditText.TrimStartAndEnd().IsEmpty() || Measure(FText::FromString(EditText)).Left<0)
        return FReply::Handled();
    for (const auto& Row : Conversations)
    {
        if (Row.Id!=ThreadId) continue;
        const bool Permitted = (Row.Id==EditTarget && Row.bEditable) || Row.Messages.ContainsByPredicate([this](const FMessage& Item){
            return Item.Id==EditTarget && Item.Kind==TEXT("outgoing") && Item.bEditable;
        });
        if (!Permitted) break;
        if (Session.Action("rewrite",TCHAR_TO_UTF8(*EditTarget),TCHAR_TO_UTF8(*EditText),"",-1))
        {
            PendingTarget = EditTarget;
            PendingVerb = TEXT("rewrite");
        }
        else ActionNotice = TEXT("Could not save this change.");
        bInboxDirty = true;
        break;
    }
    return FReply::Handled();
}

FReply SWinkDock::CancelQueueRow(FString Target)
{
    if (!Session.Action || !bPaired || !bAccount || bDetails || !Is(Mode::Writing) || !ThreadId.IsEmpty() ||
        Target.IsEmpty() || Target!=QueueActions || !PendingTarget.IsEmpty() || !SendingThread.IsEmpty() ||
        Requested.Contains(Target)) return FReply::Handled();

    // Check the root again at the click. Its permissions may have changed since the row was drawn.
    const bool Allowed = Conversations.ContainsByPredicate([&Target](const FConversation& Item){
        return Item.Id==Target && Item.bCancelable && Item.Kind!=TEXT("cancellation") &&
            (Item.Pending() || Item.State==TEXT("received") || Item.State==TEXT("working"));
    });
    if (!Allowed) return FReply::Handled();
    ActionNotice.Empty();
    if (Session.Action("cancel",TCHAR_TO_UTF8(*Target),"","",-1))
    {
        PendingTarget = Target;
        PendingVerb = TEXT("cancel");
        QueueActions.Empty();
    }
    else ActionNotice = TEXT("Request not accepted.");
    bInboxDirty = true;
    return FReply::Handled();
}

FReply SWinkDock::Manage(FString Target, FString Verb, bool Confirm)
{
    const FString Root = ThreadId.IsEmpty() ? QueueActions : ThreadId;
    if (!Session.Action || !bPaired || Root.IsEmpty() || !PendingTarget.IsEmpty() ||
        !SendingThread.IsEmpty() || Requested.Contains(Target)) return FReply::Handled();
    bool Allowed = false;
    const bool Retry = Verb == TEXT("retry");
    const auto Check = [&](const FString& Id, const FString& State, bool Cancelable)
    {
        if (Id == Target && (Retry ? State == TEXT("failed") : Verb == TEXT("cancel") && Cancelable))
            Allowed = true;
    };
    for (const auto& Row : Conversations)
    {
        if (Row.Id != Root) continue;
        Check(Row.Id,Row.State,Row.bCancelable);
        for (const auto& Message : Row.Messages)
            if (Message.Kind == TEXT("outgoing")) Check(Message.Id,Message.State,Message.bCancelable);
    }
    if (!Allowed) return FReply::Handled();
    ActionNotice.Empty();
    if (!Confirm)
    {
        ConfirmTarget = Target;
        ConfirmVerb = Verb;
    }
    else if (ConfirmTarget == Target && ConfirmVerb == Verb)
    {
        ConfirmTarget.Empty();
        ConfirmVerb.Empty();
        if (Session.Action(TCHAR_TO_UTF8(*Verb),TCHAR_TO_UTF8(*Target),"","",-1))
        {
            PendingTarget = Target;
            PendingVerb = Verb;
        }
        else ActionNotice = TEXT("Request not accepted.");
    }
    bInboxDirty = true;
    return FReply::Handled();
}

TSharedRef<SWidget> SWinkDock::TaskControls(const FString& Target, const FString& State, bool Cancelable, bool Attempted, bool Editable, const FString& CurrentText)
{
    auto Buttons = SNew(SHorizontalBox);
    const bool Retry = State == TEXT("failed");
    if (!Session.Action || (!Retry && !Cancelable) || Requested.Contains(Target)) return Buttons;
    const FString Verb = Retry ? TEXT("retry") : TEXT("cancel");
    const bool Confirm = ConfirmTarget == Target && ConfirmVerb == Verb;
    if (ThreadId.IsEmpty() && !Confirm && !Retry)
    {
        const auto Inline = [&](const TCHAR* Label, const FSlateBrush* Icon, FOnClicked OnClick)
        {
            Buttons->AddSlot().AutoWidth().Padding(Buttons->NumSlots() ? 8 : 0,0,0,0)
            [
                SNew(SBox).HeightOverride(36)
                [
                    SNew(SBorder).BorderImage(&Inactive).Padding(0)
                    [
                        SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(14,0))
                        .IsEnabled_Lambda([this]{ return PendingTarget.IsEmpty() && SendingThread.IsEmpty(); })
                        .OnClicked(OnClick).HAlign(HAlign_Center).VAlign(VAlign_Center)
                        .AccessibleText(FText::FromString(Label))
                        [
                            SNew(SHorizontalBox)
                            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,6,0)
                            [SNew(SBox).WidthOverride(18).HeightOverride(18)[SNew(SImage).Image(Icon)]]
                            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                            [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-SemiBold.ttf"),14))
                                .Text(FText::FromString(Label))]
                        ]
                    ]
                ]
            ];
        };
        if (Editable)
            Inline(TEXT("Edit"),Pencil.Get(),FOnClicked::CreateSP(this,&SWinkDock::ChangePending,Target,CurrentText));
        Inline(TEXT("Cancel"),Cross.Get(),FOnClicked::CreateSP(this,&SWinkDock::CancelQueueRow,Target));
        return Buttons;
    }
    const auto Add = [&](const TCHAR* Caption, FOnClicked OnClick)
    {
        Buttons->AddSlot().AutoWidth().Padding(4,0,0,4)
        [
            SNew(SBox).HeightOverride(36)
            [
                SNew(SBorder).BorderImage(&Outline).Padding(0)
                [
                    SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(12,0))
                    .IsEnabled_Lambda([this]{ return PendingTarget.IsEmpty() && SendingThread.IsEmpty(); })
                    .OnClicked(OnClick).HAlign(HAlign_Center).VAlign(VAlign_Center)
                    [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-SemiBold.ttf"),14))
                        .Text(FText::FromString(Caption))]
                ]
            ]
        ];
    };
    if (!EditTarget.IsEmpty())
    {
        if (EditTarget!=Target || !Editable) return Buttons;
        Add(TEXT("Back"), FOnClicked::CreateSP(this,&SWinkDock::ChangePending,FString(),FString()));
        Add(TEXT("Save"), FOnClicked::CreateSP(this,&SWinkDock::SavePending));
        return SNew(SBox).WidthOverride(390)
        [
            SNew(SVerticalBox)
            + SVerticalBox::Slot().AutoHeight().Padding(0,0,0,4)
            [
                SAssignNew(EditField,SEditableTextBox).Style(&ReplyStyle).Font(Font(TEXT("Inter-Regular.ttf"),16))
                .ForegroundColor(InkColor).FocusedForegroundColor(InkColor).BackgroundColor(FLinearColor::White)
                .IsReadOnly(!PendingTarget.IsEmpty()).Text(FText::FromString(EditText))
                .OnTextChanged_Lambda([this](const FText& Value){ EditText = Value.ToString(); })
            ]
            + SVerticalBox::Slot().AutoHeight().HAlign(HAlign_Right)
            [
                SNew(SHorizontalBox)
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Font(TEXT("Inter-Medium.ttf"),13))
                    .Text_Lambda([this]{ return FText::AsNumber(Measure(FText::FromString(EditText)).Left); })]
                + SHorizontalBox::Slot().AutoWidth()[Buttons]
            ]
        ];
    }
    if (!Confirm && Editable) Add(TEXT("Edit"), FOnClicked::CreateSP(this,&SWinkDock::ChangePending,Target,CurrentText));
    if (Confirm)
    {
        Add(TEXT("Back"), FOnClicked::CreateLambda([this]{
            ConfirmTarget.Empty(); ConfirmVerb.Empty(); bInboxDirty = true; return FReply::Handled();
        }));
    }
    const TCHAR* Caption = Retry ? (Confirm ? TEXT("Send again") : TEXT("Retry"))
        : (Confirm ? (Attempted ? TEXT("Request cancellation") : TEXT("Confirm cancellation")) : TEXT("Cancel"));
    Add(Caption, FOnClicked::CreateSP(this,&SWinkDock::Manage,Target,Verb,Confirm));
    return Buttons;
}
#endif
