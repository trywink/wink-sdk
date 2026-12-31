#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "WinkConnectionPath.h"
#include "Widgets/Layout/SWrapBox.h"
#include <cmath>
#if WITH_ACCESSIBILITY
#include "Widgets/Accessibility/SlateAccessibleMessageHandler.h"
#endif
#if PLATFORM_MAC
bool WinkMacAllowsMotion();
#endif
#include "Internationalization/Internationalization.h"
#include "HAL/PlatformApplicationMisc.h"

FReply SWinkDock::Navigate(int32 Offset)
{
    const int32 Index = ThreadOrder.IndexOfByKey(ThreadId);
    if (Index != INDEX_NONE && ThreadOrder.IsValidIndex(Index+Offset) && EditTarget.IsEmpty())
        return SelectThread(ThreadOrder[Index+Offset]);
    return FReply::Handled();
}

FReply SWinkDock::CopyReply(FString Text)
{
    FPlatformApplicationMisc::ClipboardCopy(*Text);
    CopiedUntil = FPlatformTime::Seconds()+1.5;
    return FReply::Handled();
}
FReply SWinkDock::FocusReply()
{
    if (FollowUp && SendingThread.IsEmpty()) FSlateApplication::Get().SetKeyboardFocus(FollowUp,EFocusCause::SetDirectly);
    return FReply::Handled();
}
FReply SWinkDock::SelectFilter(int32 Value)
{
    QueueActions.Empty(); ConfirmVerb.Empty(); ConfirmTarget.Empty();
    bAnimateList = Filter!=Value;
    Filter = Value;
    bInboxDirty = true;
    return FReply::Handled();
}

FReply SWinkDock::SelectThread(FString Id)
{
    ConfirmVerb.Empty(); ConfirmTarget.Empty(); ActionNotice.Empty(); ReplyError.Empty();
    ClearEdit();
    StopPreview();
    CopiedUntil = 0;
    ClearThumbnails();
    ThumbnailSlots.Reset();
    QueueActions.Empty();
    bAnimateList = ThreadId!=Id;
    ThreadId = MoveTemp(Id);
    bInboxDirty = true;
    return FReply::Handled();
}

FReply SWinkDock::Details()
{
    if (ConnectionScroll) ConnectionScroll->ScrollToStart();
    bDetails = true;
    return FReply::Handled();
}

FReply SWinkDock::CloseInbox()
{
    ThreadId.Empty();
    return Back();
}

TSharedRef<SWidget> SWinkDock::DeliveryRow(const FDelivery& Info)
{
    auto Line = SNew(SHorizontalBox);
    Line->AddSlot().FillWidth(1).VAlign(VAlign_Center)
        [SNew(STextBlock).Font(Font(TEXT("Inter-Regular.ttf"),13)).ColorAndOpacity(Color(92,90,87))
            .WrapTextAt(Info.bUpgrade ? 260 : 332).Text(FText::FromString(Info.Detail))];
    if (Info.bUpgrade)
        Line->AddSlot().AutoWidth().VAlign(VAlign_Center)
            [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(8,10)).OnClicked(this,&SWinkDock::ShowPlans)
                .AccessibleText(FText::FromString(TEXT("Upgrade")))
                [SNew(STextBlock).Font(Font(TEXT("Inter-Medium.ttf"),14)).ColorAndOpacity(Color(200,30,99))
                    .Text(FText::FromString(TEXT("Upgrade")))]];
    return Line;
}

void SWinkDock::RefreshInbox()
{
    // The bridge drains its local events independently. Only ask for news when the queue appears with work.
    if (bPaired && Session.Refresh && Conversations.ContainsByPredicate([](const FConversation& Item){ return !Item.Settled(); }))
        Session.Refresh();
}

FReply SWinkDock::ToggleQueueActions(FString Id)
{
    if (!bAccount || !bPaired || bDetails || !ThreadId.IsEmpty() || !PendingTarget.IsEmpty()) return FReply::Handled();
    for (const auto& Item : Conversations)
        if (Item.Id==Id && !Item.Settled() && Item.bCancelable && !Requested.Contains(Id))
        {
            if (!ConfirmTarget.IsEmpty()) bInboxDirty = true;
            ConfirmVerb.Empty(); ConfirmTarget.Empty();
            QueueActions = QueueActions==Id ? FString() : Id;
            break;
        }
    return FReply::Handled();
}

TSharedRef<SWidget> SWinkDock::QueueRow(const FConversation& Item, const FText& Label, TSharedRef<SWidget> Content)
{
    // Keep the pressed button in the tree until release, even when the action strip appears.
    struct FHold
    {
        TWeakPtr<SButton> Button;
        uint32 Generation = 0;
        bool Consumed = false;
    };
    const auto Hold = MakeShared<FHold>();
    const FString Id = Item.Id;
    const auto Button = SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(12)
        .AccessibleText(Label)
        .OnPressed_Lambda([this,Hold,Id]{
            Hold->Consumed = false;
            const uint32 Generation = ++Hold->Generation;
            RegisterActiveTimer(.4f,FWidgetActiveTimerDelegate::CreateLambda([this,Hold,Id,Generation](double,float){
                const auto Current = Hold->Button.Pin();
                if (Generation==Hold->Generation && Current && Current->IsPressed() && Current->HasMouseCapture())
                {
                    Hold->Consumed = true;
                    ToggleQueueActions(Id);
                }
                return EActiveTimerReturnType::Stop;
            }));
        })
        .OnReleased_Lambda([Hold]{ ++Hold->Generation; })
        .OnUnhovered_Lambda([Hold]{ ++Hold->Generation; })
        .OnClicked_Lambda([this,Hold,Id]{ return Hold->Consumed ? FReply::Handled() : OpenQueueRow(Id); })
        [Content];
    Hold->Button = Button;
    auto Row = SNew(SVerticalBox);
    Row->AddSlot().AutoHeight()[SNew(SBox).MinDesiredHeight(66)[Button]];
    if (!Item.Settled() && Item.bCancelable && !Requested.Contains(Id))
        Row->AddSlot().AutoHeight()
            [SNew(SBox).HAlign(HAlign_Left).Padding(12,0,12,12)
                .Visibility_Lambda([this,Id]{ return Visible(QueueActions==Id); })
                [TaskControls(Id,Item.State,Item.bCancelable,Item.bAttempted,Item.bEditable,Item.Instruction)]];
    return SNew(SBorder).BorderImage(&RowSurface).Padding(0)
        .OnMouseButtonDown_Lambda([this,Id](const FGeometry&,const FPointerEvent& Event){
            return Event.GetEffectingButton()==EKeys::RightMouseButton ? ToggleQueueActions(Id) : FReply::Unhandled();
        })
        [Row];
}

FReply SWinkDock::OpenQueueRow(FString Id)
{
    for (const auto& Item : Conversations)
        if (Item.Id==Id && Item.bEditable && Item.ToSend())
        {
            SelectThread(Id);
            return ChangePending(Id,Item.Instruction);
        }
    return SelectThread(Id);
}

FString SWinkDock::InboxNotice() const
{
    if (InboxState==TEXT("clear")) return {};
    if (InboxState==TEXT("notPaired")) return TEXT("Not paired");
    if (InboxState==TEXT("pending")) return TEXT("Pending");
    if (InboxState==TEXT("revoked")) return TEXT("Revoked");
    if (InboxState==TEXT("differentRelay")) return TEXT("Different Wink Cloud");
    if (InboxState==TEXT("unreachable")) return TEXT("Can’t reach Wink Cloud");
    if (InboxState==TEXT("outdated")) return TEXT("Update the app to use Wink Cloud");
    if (InboxState==TEXT("neverConnected")) return TEXT("Your computer has never connected");
    if (InboxState==TEXT("checking")) return TEXT("Checking…");
    if (InboxState==TEXT("waiting")) return TEXT("Waiting for agent status");
    if (InboxState==TEXT("echo")) return TEXT("Echo only");
    if (InboxState==TEXT("lastContact")) return TEXT("No contact with your computer for ")+InboxReason+TEXT(" min");
    if (InboxState==TEXT("unattended"))
        return !InboxReason.IsEmpty() ? InboxReason : TEXT("Your computer is connected, but ")+
            (AgentName.IsEmpty() ? FString(TEXT("the agent")) : AgentName)+TEXT(" is not listening");
    if (InboxState==TEXT("computerOffline") || InboxState==TEXT("lastConnection"))
    {
        FDateTime When;
        if (!FDateTime::ParseIso8601(*InboxAt,When)) return TEXT("Not updated");
        const auto Prefix = InboxState==TEXT("computerOffline") ? TEXT("Computer offline since ") : TEXT("Last connection · ");
        const auto Time = FText::AsTime(When,EDateTimeStyle::Short).ToString();
        return Prefix + (FText::AsDate(When).EqualTo(FText::AsDate(FDateTime::UtcNow())) ? Time :
            FText::AsDateTime(When,TEXT("MMM d"),FString(),FInternationalization::Get().GetCulture(TEXT("en"))).ToString()+TEXT(" ")+Time);
    }
    if (bOutdated) return TEXT("Update the app to use Wink Cloud");
    if (Activity==TEXT("resting")) return TEXT("Not updated");
    if (Light==TEXT("green")) return {};
    if (Light==TEXT("echo")) return TEXT("Echo only");
    if (Light==TEXT("orange")) return TEXT("Your computer has never connected");
    if (Light==TEXT("red")) return TEXT("Can’t reach Wink Cloud");
    if (Light==TEXT("yellow")) return TEXT("Waiting for agent status");
    return TEXT("Checking…");
}

static bool WinkAllowsMotion()
{
#if WITH_ACCESSIBILITY
    if (FSlateApplication::Get().GetAccessibleMessageHandler()->IsActive()) return false;
#endif
#if PLATFORM_MAC
    return WinkMacAllowsMotion();
#else
    return false;
#endif
}

void SWinkDock::FadeIn(TSharedRef<SWidget> Widget, float Duration)
{
    if (!WinkAllowsMotion()) return;
    Widget->SetRenderOpacity(.35f);
    const double StartTime = FSlateApplication::Get().GetCurrentTime();
    RegisterActiveTimer(0.f,FWidgetActiveTimerDelegate::CreateLambda(
        [Weak=TWeakPtr<SWidget>(Widget),StartTime,Duration](double Now,float)
        {
            const auto Target = Weak.Pin();
            if (!Target) return EActiveTimerReturnType::Stop;
            const float Fraction = FMath::Clamp(float((Now-StartTime)/Duration),0.f,1.f);
            Target->SetRenderOpacity(1.f-.65f*FMath::Square(1.f-Fraction));
            return Fraction<1.f ? EActiveTimerReturnType::Continue : EActiveTimerReturnType::Stop;
        }));
}

void SWinkDock::CheckLinkMotion()
{
    const double Now = FPlatformTime::Seconds();
    if (Now < NextMotionCheck) return;
    NextMotionCheck = Now + .5;
    if (PulseLinks != WinkAllowsMotion()) bInboxDirty = true;
}

TSharedRef<SWidget> SWinkDock::ConnectionPath(bool Tight)
{
    bool Low = false;
    const auto Remaining = Quota(Low);
    const float Side = Tight ? 16 : 20;
    const float Gap = Tight ? 3 : 4;
    using LinkState = WinkConnection::State;
    const auto Nodes = WinkConnection::Path(TCHAR_TO_UTF8(*Activity),TCHAR_TO_UTF8(*Light),bOutdated);
    const bool Online = Nodes.Cloud==LinkState::Online;
    const bool Connected = Nodes.Computer==LinkState::Online;
    const bool Ready = Nodes.Agent==LinkState::Ready;
    const bool Checking = Nodes.Cloud==LinkState::Unknown;
    const auto Idle = Checking ? Color(92,90,87) : Color(153,44,70);
    const auto IdleLink = Checking ? Idle : Color(220,38,38);
    const auto Success = Color(22,163,74);
    auto Path = SNew(SHorizontalBox);
    auto Group = SNew(SHorizontalBox);
    auto Node = [&](const TSharedRef<SHorizontalBox>& Owner, const Brush& Symbol, bool Good, float Width, float After)
    {
        auto Tint = Good ? Success : Symbol==NodeDuplex ? IdleLink : Idle;
        if (Symbol==NodeDuplex && Owner==Group) Tint.A = .48f;
        Owner->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,After,0)
            [SNew(SBox).WidthOverride(Width).HeightOverride(Width)
                [SNew(SImage).Image(Symbol.Get()).ColorAndOpacity(Tint)]];
    };
    HasOnlineLink = WinkConnection::CanPulse(TCHAR_TO_UTF8(*Activity),Nodes);
    PulseLinks = HasOnlineLink && WinkAllowsMotion();
    const auto Link = [&](bool Good)
    {
        const float Width = Tight ? 9 : 13;
        if (!Good || !PulseLinks)
        {
            Node(Path,NodeDuplex,Good,Width,Gap);
            return;
        }
        Path->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,Gap,0)
        [
            SNew(SBox).WidthOverride(Width).HeightOverride(20).HAlign(HAlign_Center).VAlign(VAlign_Center)
            [
                SNew(SBox).WidthOverride(5).HeightOverride(5)
                .RenderTransform_Lambda([Tight]() -> TOptional<FSlateRenderTransform> {
                    return FSlateRenderTransform(FVector2f(WinkConnection::PulseOffset(FPlatformTime::Seconds(),Tight),0));
                })
                [SNew(SImage).Image(&PulseDot)]
            ]
        ];
    };
    Node(Path,NodeTablet,Online,Side,Gap);
    Link(Online);
    if (Remaining.IsEmpty()) Node(Path,NodeCloud,Online,Side,Gap);
    else
    {
        auto Cloud = SNew(SHorizontalBox);
        Node(Cloud,NodeCloud,Online,Side,3);
        Cloud->AddSlot().AutoWidth().VAlign(VAlign_Center)
            [SNew(SBox).MinDesiredWidth(Tight ? 26.f : 28.f).HAlign(HAlign_Center)
                [SNew(STextBlock).Font(Font(TEXT("Inter-SemiBold.ttf"),Tight ? 11 : 12))
                .ColorAndOpacity(Low ? Color(162,92,12) : InkColor).Text(FText::FromString(Remaining))]];
        Path->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,Gap,0)
            [SNew(SBorder).BorderImage(&LinkGroup).Padding(Tight ? FMargin(3,4,5,4) : FMargin(5,4,7,4))
                [SNew(SBox).MinDesiredHeight(20)[Cloud]]];
    }
    Link(Connected);
    Node(Group,NodeMonitor,Connected,Side,2);
    Node(Group,NodeDuplex,Ready,14,2);
    Node(Group,NodeSpark,Ready,Side,0);
    Path->AddSlot().AutoWidth().VAlign(VAlign_Center)[SNew(SBorder).BorderImage(&LinkGroup).Padding(5,4)[SNew(SBox).MinDesiredHeight(20)[Group]]];
    const auto Status = [](LinkState Value)
    {
        switch (Value)
        {
        case LinkState::Online: return TEXT("Online");
        case LinkState::Offline: return TEXT("Offline");
        case LinkState::Checking: return TEXT("Checking");
        case LinkState::Inactive: return TEXT("Inactive");
        case LinkState::Echo: return TEXT("Echo only");
        case LinkState::Ready: return TEXT("Ready");
        default: return TEXT("Unknown");
        }
    };
    auto Spoken = FString::Printf(TEXT("Connection and usage. Wink Cloud, %s. Computer, %s. Agent, %s."),
        Status(Nodes.Cloud),Status(Nodes.Computer),Status(Nodes.Agent));
    if (Activity==TEXT("resting")) Spoken += TEXT(" ") + InboxNotice();
    return SNew(SButton).ButtonStyle(&ButtonStyle).OnClicked(this,&SWinkDock::Details).ContentPadding(0)
        .AccessibleText(FText::FromString(Spoken + (Remaining.IsEmpty() ? FString() : TEXT(" Weekly quota remaining, ")+Remaining)))
        .ToolTipText(FText::FromString(TEXT("Connection and usage")))
        [SNew(SBox).HeightOverride(44).VAlign(VAlign_Center)[Path]];
}

// Match the light panel elevation without blurring the viewport or resizing the
// input surface. A nine-slice mask keeps the soft edge constant as the list grows.
namespace
{
    constexpr int ShadowExtent = 40;
    constexpr int ShadowDrop = 12;
}

void SWinkDock::PrepareInboxShadow()
{
    if (InboxShadow) return;
    constexpr int Radius = 22;
    constexpr int Slice = ShadowExtent * 2 + Radius;
    constexpr int Side = 2 * Slice + 4;
    constexpr float Sigma = 16.f;
    TArray<uint8> Mask;
    Mask.SetNumUninitialized(Side * Side * 4);
    for (int Y=0; Y<Side; ++Y)
        for (int X=0; X<Side; ++X)
        {
            // Integrate a Gaussian across the edge of the rounded rectangle.
            const float DX = ShadowExtent+Radius-.5f-FMath::Min(X,Side-X-1);
            const float DY = ShadowExtent+Radius-.5f-FMath::Min(Y,Side-Y-1);
            const float Distance = DX>0 && DY>0 ? FMath::Sqrt(DX*DX+DY*DY) : FMath::Max(DX,DY);
            const float Alpha = .08f * std::erfc((Distance-Radius)/(Sigma*FMath::Sqrt(2.f)));
            const int Offset = 4*(Y*Side+X);
            Mask[Offset]=29; Mask[Offset+1]=22; Mask[Offset+2]=22;
            Mask[Offset+3]=uint8(FMath::RoundToInt(255*Alpha));
        }
    InboxShadow = MakeBrush(TEXT("Wink.InboxShadow"),Side,Side,Mask);
    if (InboxShadow)
    {
        InboxShadow->DrawAs = ESlateBrushDrawType::Box;
        InboxShadow->Margin = FMargin(float(Slice)/Side);
    }
}

void SWinkDock::RenderInbox()
{
    bInboxDirty = false;
    OrderThreads();
    ReplyQuestion.Empty();
    const bool RestoreEdit = !EditTarget.IsEmpty() && (!EditField || EditField->HasFocusedDescendants());
    EditField.Reset();
    const bool Restore = FollowUp && FollowUp->HasFocusedDescendants();
    FollowUp.Reset();
    ReplyCounter.Reset();
    const FConversation* Thread = Conversations.FindByPredicate([this](const FConversation& Item){ return Item.Id == ThreadId; });
    if (!Thread) ThreadId.Empty();
    HistoryWidth = InboxWidth();
    const bool HasTick = Thread && ((Thread->Settled() && FollowIds.Contains(ThreadId)) || Ticked==ThreadId);
    const bool NarrowThread = Thread && HistoryWidth<350;
    const float ThreadInset = NarrowThread ? 12.f : 20.f;
    const float InnerWidth = HistoryWidth-2*ThreadInset;
    const float PromptWidth = FMath::Min(336.f,InnerWidth-28);
    const bool WideInbox = HistoryWidth>=396;
    bool TightInbox = false;
    TSharedPtr<SWidget> Connection;
    if (!Thread)
    {
        const float Scale = GetCachedGeometry().GetAccumulatedLayoutTransform().GetScale();
        Connection = ConnectionPath(false);
        Connection->SlatePrepass(Scale);
        auto Title = SNew(STextBlock).Font(Font(TEXT("SpaceGrotesk-Bold.ttf"),17)).Text(FText::FromString(TEXT("Inbox")));
        Title->SlatePrepass(Scale);
        // Insets, close button and three regular gaps leave the rest for text and status.
        TightInbox = HistoryWidth-40-36-3*8 < Title->GetDesiredSize().X+Connection->GetDesiredSize().X;
        if (TightInbox) Connection = ConnectionPath(true);
    }
    const auto Caption = Font(TEXT("Inter-Regular.ttf"),13);
    const auto Small = Font(TEXT("Inter-Medium.ttf"),13);
    const auto Medium = Font(TEXT("Inter-Medium.ttf"),15);
    const auto Body = Font(TEXT("Inter-Regular.ttf"),16);
    const auto MessageFont = Font(TEXT("Inter-Regular.ttf"),14);
    const auto OptionFont = Font(TEXT("Inter-SemiBold.ttf"),14);
    auto Overline = Font(TEXT("Inter-SemiBold.ttf"),12);
    // Slate truncates tracking to physical pixels using the font size in
    // points. Round the 0.96-unit section tracking up to one layout unit.
    Overline.LetterSpacing = Thread ? 80 : FMath::CeilToInt(1000.f / Overline.Size);
    const auto Secondary = Color(92,90,87);
    auto Content = SNew(SVerticalBox);
    auto Header = SNew(SHorizontalBox);
    Content->AddSlot().AutoHeight()[Header];
    if (Thread)
    {
        Header->AddSlot().AutoWidth().Padding(0,0,8,0)
        [SNew(SBorder).BorderImage(&CloseSurface).Padding(0)
            [Action(TEXT("Back to inbox"),BackIcon.Get(),FOnClicked::CreateSP(this,&SWinkDock::Back),true,36)]];
    }
    else if (WideInbox)
    {
        Header->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,8,0)
        [SNew(SBox).WidthOverride(24).HeightOverride(24)[SNew(SImage).Image(QueueAccent.Get())]];
    }
    if (HasTick) Header->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,8,0)[TickButton(*Thread,false)];
    Header->AddSlot().FillWidth(1).VAlign(VAlign_Center)
    [
        SNew(STextBlock).Font(Font(TEXT("SpaceGrotesk-Bold.ttf"),HasTick && NarrowThread ? 12 : (Thread && !NarrowThread) || WideInbox ? 20 : TightInbox ? 15 : 17)).ColorAndOpacity(InkColor)
        .OverflowPolicy(ETextOverflowPolicy::Ellipsis).Clipping(EWidgetClipping::ClipToBounds)
        .Text(FText::FromString(Thread ? TEXT("Conversation") : TEXT("Inbox")))
    ];
    if (!Thread) Header->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(0,-4,TightInbox ? 4 : 8,-4)[Connection.ToSharedRef()];
    const int32 Index = Thread ? ThreadOrder.IndexOfByKey(ThreadId) : INDEX_NONE;
    if (Index != INDEX_NONE)
    {
        const auto Arrow = [&](int32 Offset)
        {
            Header->AddSlot().AutoWidth()
            [
                SNew(SBorder).BorderImage(&CloseSurface).Padding(0)
                [
                    Action(Offset<0 ? TEXT("Previous task") : TEXT("Next task"),Offset<0 ? BackIcon.Get() : NextIcon.Get(),
                        FOnClicked::CreateSP(this,&SWinkDock::Navigate,Offset),
                        ThreadOrder.IsValidIndex(Index+Offset) && EditTarget.IsEmpty(),36)
                ]
            ];
        };
        Arrow(-1);
        Header->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(4,0)
        [SNew(STextBlock).Font(Caption).ColorAndOpacity(Secondary)
            .Text(FText::FromString(FString::Printf(TEXT("%d/%d"),Index+1,ThreadOrder.Num())))];
        Arrow(1);
    }
    else if (Thread)
    {
        // The open task moved out of the conversation order. Dismiss the whole overlay.
        const FText CloseLabel = FText::FromString(TEXT("Close conversation"));
        static const FButtonStyle NoFill = FButtonStyle()
            .SetNormal(FSlateNoResource()).SetHovered(FSlateNoResource())
            .SetPressed(FSlateNoResource()).SetDisabled(FSlateNoResource());
        auto Dismiss = SNew(SButton).ButtonStyle(&NoFill).IsFocusable(true).ContentPadding(0)
            .HAlign(HAlign_Center).VAlign(VAlign_Center).ToolTipText(CloseLabel).AccessibleText(CloseLabel)
            .OnClicked_Lambda([this, Root = ThreadId]()
            {
                if (!bAccount || bDetails || ThreadId != Root || ThreadOrder.Contains(Root))
                    return FReply::Handled();
                SelectThread(FString());
                bAccount = false;
                bReturnToDraft = false;
                FSlateApplication::Get().SetUserFocusToGameViewport(0);
                return Fold();
            });
        // Keep all three visual states inside the disc, with four more points for input.
        Dismiss->SetContent(
            SNew(SBox).WidthOverride(36).HeightOverride(36)
            [
                SNew(SBorder).BorderImage(&CloseSurface).Padding(0)
                [
                    SNew(SBorder).Padding(8).BorderImage_Lambda([this, Weak = TWeakPtr<SButton>(Dismiss)]() -> const FSlateBrush*
                    {
                        const auto Button = Weak.Pin();
                        return Button && (Button->IsHovered() || Button->IsPressed()) ? &Hover : FCoreStyle::Get().GetBrush("NoBrush");
                    })
                    [SNew(SImage).Image(Cross.Get())]
                ]
            ]);
        Header->AddSlot().AutoWidth().VAlign(VAlign_Center).Padding(-4)
        [SNew(SBox).WidthOverride(44).HeightOverride(44)[Dismiss]];
    }
    else
    {
        Header->AddSlot().AutoWidth()
        [SNew(SBorder).BorderImage(&CloseSurface).Padding(0)
            [Action(TEXT("Close inbox"),Cross.Get(),FOnClicked::CreateSP(this,&SWinkDock::CloseInbox),true,36)]];
    }

    HistoryHeight = Room();
    const bool Compact = HistoryHeight < (Thread ? 250 : 400);
    auto List = SNew(SScrollBox).Style(&HistoryStyle).ScrollBarVisibility(EVisibility::Collapsed).ScrollBarThickness(FVector2D(0,0)).ScrollBarPadding(FMargin(0));
    TSharedPtr<SWidget> Input;
    TSharedPtr<SBox> NoticeBox;
    bool StackedTabs = false;
    if (Thread)
    {
        const auto Entry = [&](const TCHAR* Name, const FString& Text, bool FromUser=false, FString Task={}, FString Format={}, bool HasVoice=false)
        {
            auto Line = SNew(SHorizontalBox);
            const bool RootTask = FromUser && Task == Thread->Id;
            const bool Sent = FromUser && !RootTask;
            if (RootTask || (Sent && !Format.IsEmpty()))
            {
                const int32 Kind = Format == TEXT("image") ? 0 : Format == TEXT("audio") ? 1 : Format == TEXT("video") ? 2 : -1;
                if (Session.Preview && Kind>=0 && (Kind || Session.Image))
                    Line->AddSlot().AutoWidth().Padding(0,0,12,0).VAlign(VAlign_Center)
                        [ItemThumbnail(Task,Kind,HasVoice && Kind!=1)];
                else if (RootTask)
                {
                    auto Lines = SNew(SVerticalBox);
                    for (int32 Length : {40,28,34})
                        Lines->AddSlot().AutoHeight().HAlign(HAlign_Left).Padding(0,3)
                            [SNew(SBox).WidthOverride(Length).HeightOverride(6)
                                [SNew(SBorder).BorderImage(&Skeleton).Padding(0)]];
                    Line->AddSlot().AutoWidth().Padding(0,0,12,0)
                        [SNew(SBox).WidthOverride(56).HeightOverride(56)
                            [SNew(SBorder).BorderImage(&Thumb).VAlign(VAlign_Center).Padding(8)[Lines]]];
                }
            }
            auto Words = SNew(SVerticalBox);
            if (*Name)
                Words->AddSlot().AutoHeight()
                    [SNew(STextBlock).Font(Caption).ColorAndOpacity(Secondary).Text(FText::FromString(Name))];
            Words->AddSlot().AutoHeight()
                [SNew(STextBlock).LineHeightPercentage(RootTask ? 1.1f : 1.15f).Font(RootTask ? Medium : MessageFont).ColorAndOpacity(Sent ? Color(255,246,239) : InkColor).WrapTextAt(
                    RootTask ? InnerWidth-(Thread->bHasVoice ? 118 : 92) : Sent && Format.IsEmpty() ? PromptWidth : InnerWidth-(HasVoice ? 148 : 110))
                    .Text(FText::FromString(Text))];
            Line->AddSlot().FillWidth(1).VAlign(RootTask ? VAlign_Top : VAlign_Center)[Words];
            List->AddSlot().HAlign(RootTask ? HAlign_Fill : Sent ? HAlign_Right : HAlign_Left).Padding(0,RootTask ? 2 : 10,0,0)
            [SNew(SBorder).BorderImage(RootTask ? &RowSurface : Sent ? &UserBubble : &AgentBubble)
                .Padding(RootTask ? FMargin(12) : FMargin(14,10))[Line]];
        };
        Entry(TEXT(""),Thread->Instruction.IsEmpty() ? TEXT("Attachment") : Thread->Instruction,true,Thread->Id,Thread->MediaType,Thread->bHasVoice);
        if (!Thread->Delivery.Detail.IsEmpty())
            List->AddSlot().Padding(8,6)[DeliveryRow(Thread->Delivery)];
        if (Thread->Kind != TEXT("cancellation"))
            List->AddSlot().HAlign(HAlign_Right)[TaskControls(Thread->Id,Thread->State,Thread->bCancelable,Thread->bAttempted,Thread->bEditable,Thread->Instruction)];
        const auto AnswerBlock = [&](const FString& Text)
        {
            if (Text.IsEmpty()) return;
            List->AddSlot().Padding(0,10,0,6)
                [SNew(SBox).MinDesiredHeight(20).VAlign(VAlign_Center)[SNew(STextBlock).Font(Caption).ColorAndOpacity(Secondary).Text(FText::FromString(TEXT("Answer")))]];
            List->AddSlot()
                [SNew(SBorder).BorderImage(&AnswerSurface).Padding(14,10)
                    [SNew(STextBlock).Font(MessageFont).LineHeightPercentage(1.16f).ColorAndOpacity(InkColor).WrapTextAt(InnerWidth-28).Text(FText::FromString(Text))]];
            List->AddSlot().Padding(0,6,0,0)
            [
                SNew(SBox).HeightOverride(36)
                [
                    SNew(SHorizontalBox)
                    + SHorizontalBox::Slot().AutoWidth()
                    [
                        SNew(SButton).ButtonStyle(&TabStyle).ContentPadding(0).AccessibleText(FText::FromString(TEXT("Copy reply")))
                        .OnClicked(this,&SWinkDock::CopyReply,Text)
                        [
                            SNew(SHorizontalBox)
                            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,6,0)
                                [SNew(SBox).WidthOverride(18).HeightOverride(18)[SNew(SImage).Image_Lambda([this]{ return FPlatformTime::Seconds()<CopiedUntil ? TickIcon.Get() : CopyIcon.Get(); }).ColorAndOpacity_Lambda([this]{ return FSlateColor(FPlatformTime::Seconds()<CopiedUntil ? InkColor : FLinearColor::White); })]]
                            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                                [SNew(STextBlock).Font(OptionFont).ColorAndOpacity(InkColor).Text_Lambda([this]{
                                    return FText::FromString(FPlatformTime::Seconds()<CopiedUntil ? TEXT("Copied") : TEXT("Copy")); })]
                        ]
                    ]
                    + SHorizontalBox::Slot().FillWidth(1).HAlign(HAlign_Right)
                    [
                        SNew(SButton).ButtonStyle(&TabStyle).ContentPadding(FMargin(20,0,0,0)).VAlign(VAlign_Center).AccessibleText(FText::FromString(TEXT("Reply")))
                            .IsEnabled_Lambda([this]{ return FollowUp.IsValid() && SendingThread.IsEmpty(); })
                            .OnClicked(this,&SWinkDock::FocusReply)
                            [SNew(STextBlock).Font(OptionFont).ColorAndOpacity(Color(200,30,99)).Text(FText::FromString(TEXT("Reply")))]
                    ]
                ]
            ];
        };
        FString Question;
        bool HasEntry = false;
        for (const auto& Message : Thread->Messages)
        {
            const bool Outgoing = Message.Kind == TEXT("outgoing");
            const bool IsQuestion = Message.Kind == TEXT("question");
            HasEntry |= Message.Kind == TEXT("reply") || Message.Kind == TEXT("note") || Message.Kind == TEXT("step");
            const TCHAR* Name = Outgoing || Message.Kind == TEXT("reply") ? TEXT("") : IsQuestion ? TEXT("Question") : TEXT("Update");
            if (Message.Kind == TEXT("reply") && (Message.About.IsEmpty() || Message.About == Thread->Id))
                AnswerBlock(Message.Text);
            else if (!IsQuestion) Entry(Message.Header.IsEmpty() ? Name : *Message.Header,
                Message.Text.IsEmpty() && Outgoing ? TEXT("Sending…") : Message.Text,Outgoing,Message.Id,Message.MediaType,Message.bHasVoice);
            if (Outgoing)
            {
                List->AddSlot().HAlign(HAlign_Right)[TaskControls(Message.Id,Message.State,Message.bCancelable,Message.bAttempted,Message.bEditable,Message.Text)];
                const TCHAR* Progress = Message.State == TEXT("done") ? TEXT("Handled") :
                    Message.State == TEXT("received") ? TEXT("On your computer") :
                    Message.State == TEXT("pending") ? TEXT("Queued") : nullptr;
                if (!Message.Delivery.Detail.IsEmpty())
                    List->AddSlot().Padding(8,6)[DeliveryRow(Message.Delivery)];
                else if (Progress)
                    List->AddSlot().HAlign(HAlign_Right).Padding(6,4,6,0)
                        [SNew(STextBlock).Font(Caption).ColorAndOpacity(Secondary).Text(FText::FromString(Progress))];
            }
            if (!IsQuestion) continue;
            const FMessage* Answer = Thread->Messages.FindByPredicate([&Message](const FMessage& Other)
                { return Other.Kind == TEXT("outgoing") && Other.Question == Message.Id; });
            const bool Open = !Thread->Answered(Message.Id);
            if (Open) Question = Message.Id;
            auto Options = SNew(SWrapBox).PreferredSize(PromptWidth).InnerSlotPadding(FVector2D(8,8));
            for (int32 I=0; I<Message.Options.Num(); ++I)
            {
                const bool Picked = Open ? Message.Picked.Contains(I) : Answer && Answer->AnswerMarks.Contains(I);
                const auto OptionInk = Open ? (Picked ? InkColor : Color(200,30,99)) : (Picked ? Color(138,16,70) : Secondary);
                Options->AddSlot()
                [
                    SNew(SBox).MinDesiredHeight(36)
                    [
                        SNew(SBorder).BorderImage(Open ? (Picked ? &Primary : &OptionEdge) : (Picked ? &OptionMark : &SavedEdge)).BorderBackgroundColor(FLinearColor(1,1,1,Open ? 1.f : .65f)).Padding(0)
                        [
                            SNew(SButton).ButtonStyle(&TabStyle).ContentPadding(FMargin(14,6))
                            .AccessibleText(FText::FromString(Message.Options[I]+(Picked ? TEXT(", selected") : TEXT(""))))
                            .VAlign(VAlign_Center)
                            .IsEnabled(Open && Session.Action && SendingThread.IsEmpty() && !HasReplyMedia())
                            .OnClicked(this,&SWinkDock::Respond,ThreadId,Message.Id,I)
                            [
                                SNew(SHorizontalBox)
                                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                                [
                                    SNew(SBox).WidthOverride(16).HeightOverride(16).Visibility(Visible(Message.bMultiple))
                                    [SNew(SBorder).BorderImage(Picked ? (Open ? &OptionCheck : &OptionSaved) : Open ? &OptionBox : &OptionOff).Padding(2)
                                        [SNew(SImage).Image(TickIcon.Get()).ColorAndOpacity(OptionInk).Visibility(Visible(Picked))]]
                                ]
                                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(Message.bMultiple ? 6 : 0,0,0,0)
                                [SNew(STextBlock).Font(OptionFont).ColorAndOpacity(OptionInk).WrapTextAt(PromptWidth-56)
                                    .Text(FText::FromString(Message.Options[I]))]
                            ]
                        ]
                    ]
                ];
            }
            if (Open && Message.bMultiple && !Message.Options.IsEmpty())
            {
                // Slate applies disabled opacity to both children. Match the arrow's
                // baked color to the label before that blend.
                const auto DisabledInk = Color(74,73,74);
                const auto SendTint = DisabledInk / Color(119,115,110);
                const bool Ready = !Message.Picked.IsEmpty() && Session.Action && SendingThread.IsEmpty() && !HasReplyMedia();
                Options->AddSlot()
                [
                    SNew(SBox).WidthOverride(83).HeightOverride(36)
                    [
                        SNew(SBorder).BorderImage(Ready ? &Primary : &Inactive).BorderBackgroundColor(FLinearColor(1,1,1,Ready ? 1.f : .55f)).Padding(0)
                        [
                            SNew(SButton).ButtonStyle(&TabStyle).ContentPadding(FMargin(0,0,4,0)).IsEnabled(Ready).AccessibleText(FText::FromString(TEXT("Send selected answers")))
                            .HAlign(HAlign_Center).VAlign(VAlign_Center).OnClicked(this,&SWinkDock::Respond,ThreadId,Message.Id,int32(-2))
                            [
                                SNew(SHorizontalBox)
                                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,6,0)
                                [SNew(SBox).WidthOverride(18).HeightOverride(18)[SNew(SImage).Image(Ready ? SendActive.Get() : Send.Get())
                                    .ColorAndOpacity(Ready ? FLinearColor::White : SendTint)]]
                                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                                [SNew(STextBlock).Font(OptionFont).ColorAndOpacity(Ready ? InkColor : DisabledInk).Text(FText::FromString(TEXT("Send")))]
                            ]
                        ]
                    ]
                ];
            }
            auto Prompt = SNew(SVerticalBox);
            if (!Message.Header.IsEmpty())
                Prompt->AddSlot().AutoHeight().Padding(0,0,0,2)
                    [SNew(SBox).MinDesiredHeight(16).VAlign(VAlign_Center)[SNew(STextBlock).Font(Overline).ColorAndOpacity(Color(200,30,99)).WrapTextAt(PromptWidth)
                        .Text(FText::FromString(Message.Header.ToUpper()))]];
            Prompt->AddSlot().AutoHeight()
                [SNew(SBox).MinDesiredHeight(20).VAlign(VAlign_Center)[SNew(STextBlock).Font(MessageFont).ColorAndOpacity(InkColor).WrapTextAt(PromptWidth).Text(FText::FromString(Message.Text))]];
            if (!Message.Options.IsEmpty()) Prompt->AddSlot().AutoHeight().Padding(0,10,0,0)[Options];
            List->AddSlot().HAlign(HAlign_Left).Padding(0,10,0,0)
                [SNew(SBorder).BorderImage(Open ? &QuestionEdge : &AgentBubble).Padding(14,10)[Prompt]];
        }
        if (!HasEntry && !Thread->Reply.IsEmpty())
        {
            if (Thread->State==TEXT("done")) AnswerBlock(Thread->Reply);
            else Entry(TEXT("Update"), Thread->Reply);
        }
        if (!ActionNotice.IsEmpty()) Entry(TEXT("Status"),ActionNotice);
        if (!ReplyError.IsEmpty()) Entry(TEXT("Reply"), ReplyError);
        if (Session.Action && EditTarget.IsEmpty() && Thread->State != TEXT("failed"))
        {
            ReplyQuestion = Question;
            const FString Root = ThreadId;
            const auto ReplyField = SNew(SBox).MinDesiredHeight(Compact ? 40 : 48).MaxDesiredHeight(Compact ? 40 : 117)
                [
                    SNew(SOverlay)
                    + SOverlay::Slot()
                    [
                        SAssignNew(FollowUp,SMultiLineEditableTextBox)
                            .Marshaller(MakeShared<FWinkTextMarshaller>())
                            .AutoWrapText(true).LineHeightPercentage(1.25f)
                            .Padding(Compact ? FMargin(12,6) : FMargin(12,14,12,15))
                            .AccessibleText(FText::FromString(TEXT("Write a message")))
                            .Style(&ReplyStyle).Font(Body).Text(FText::FromString(Thread->DraftText))
                        .ForegroundColor(InkColor).FocusedForegroundColor(InkColor).BackgroundColor(FLinearColor::White)
                        .IsReadOnly(!SendingThread.IsEmpty()).OnTextChanged_Lambda([this,Root](const FText& Value)
                        {
                            CountReply(Value);
                            for (auto& Row : Conversations) if (Row.Id == Root) Row.DraftText = Value.ToString();
                        })
                    ]
                    // Slate fades multiline hints to 35%. Keep the prompt at the caption contrast.
                    + SOverlay::Slot().VAlign(VAlign_Center).Padding(14,0)
                    [
                        SNew(STextBlock).Font(Body).ColorAndOpacity(Color(92,90,87))
                        .Visibility_Lambda([this]{ return FollowUp && FollowUp->GetText().IsEmpty() ?
                            EVisibility::HitTestInvisible : EVisibility::Collapsed; })
                        .Text(FText::FromString(TEXT("Write a message")))
                    ]
                ];
            const auto Tools = AttachmentTools();
            Tools->SlatePrepass(GetCachedGeometry().GetAccumulatedLayoutTransform().GetScale());
            // Leave all media controls and the character balance visible before adding the send title.
            const bool VoiceDraft = !Thread->DraftVoice.IsEmpty();
            const bool IconOnly = Tools->GetDesiredSize().X + 46 + (VoiceDraft ? 92 : 0) + 83 > InnerWidth;
            const auto ComposerRow = SNew(SHorizontalBox)
                + SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
                [Tools]
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(4,0,8,0)
                [BalanceView(ReplyCounter,ReplyBalance)]
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                [
                    SNew(SBox).Visibility(Visible(VoiceDraft)).WidthOverride(92).HeightOverride(44).Padding(0,0,12,0)
                    [
                            SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(0,4)).HAlign(HAlign_Fill).VAlign(VAlign_Fill)
                            .AccessibleText(FText::FromString(TEXT("Discard"))).IsEnabled(SendingThread.IsEmpty())
                            .OnClicked_Lambda([this,Root]
                            {
                                if (!ActiveReply(Root) || !ReplyNote() ||
                                    bViewing || !SendingThread.IsEmpty()) return FReply::Handled();
                                for (auto& Row : Conversations) if (Row.Id==Root)
                                {
                                    Row.DraftText.Empty();
                                    Row.DraftVoice.Empty();
                                    bInboxDirty = true;
                                    break;
                                }
                                return FReply::Handled();
                            })
                            [SNew(SBorder).BorderImage(&Outline).Padding(0).HAlign(HAlign_Center).VAlign(VAlign_Center)
                                [SNew(STextBlock).Text(FText::FromString(TEXT("Discard"))).Font(Font(TEXT("Inter-SemiBold.ttf"),14)).ColorAndOpacity(InkColor)]
                            ]
                    ]
                ]
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                [
                    SNew(SBox).WidthOverride(IconOnly ? 36 : 83).HeightOverride(36)
                    [
                        SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(0)
                        .AccessibleText(FText::FromString(TEXT("Send"))).IsEnabled_Lambda([this]{ return CanRespond(); })
                        .OnClicked(this,&SWinkDock::Respond,Root,Question,int32(-1))
                        [
                            SNew(SBorder).Padding(IconOnly ? 0 : 10,0).HAlign(HAlign_Center).VAlign(VAlign_Center)
                            .BorderImage_Lambda([this]()->const FSlateBrush*{ return CanRespond() ? &Primary : &Inactive; })
                            [
                                SNew(SHorizontalBox)
                                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,IconOnly ? 0 : 6,0)
                                [SNew(SBox).WidthOverride(18).HeightOverride(18)[SNew(SImage).Image_Lambda([this]{ return CanRespond() ? SendActive.Get() : Send.Get(); })]]
                                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                                [SNew(STextBlock).Visibility(Visible(!IconOnly)).ColorAndOpacity_Lambda([this,Secondary]{ return FSlateColor(CanRespond() ? InkColor : Secondary); }).Font(Font(TEXT("Inter-SemiBold.ttf"),14))
                                    .Text(FText::FromString(TEXT("Send")))]
                            ]
                        ]
                    ]
                ];
            auto Stack = SNew(SVerticalBox);
            Stack->AddSlot().AutoHeight().Padding(0,0,0,Compact ? 2 : 14)[ReplyField];
            Stack->AddSlot().AutoHeight().Padding(0,HistoryHeight >= 400 ? 2 : 0)[ComposerRow];
            Input = Stack;
            CountReply(FText::FromString(Thread->DraftText));
        }
    }
    else
    {
        // Keep the half-unit baseline adjustment only when it fits a device pixel.
        const float Scale = GetCachedGeometry().GetAccumulatedLayoutTransform().GetScale();
        const float Baseline = Scale*.5f >= 1.f ? .5f : 0.f;
        const FString Summary = InboxNotice();
        if (!Summary.IsEmpty())
            Content->AddSlot().AutoHeight().Padding(0,8,0,0)
                [SAssignNew(NoticeBox,SBox).MinDesiredHeight(18).MaxDesiredHeight(54).VAlign(VAlign_Center)
                    [SNew(STextBlock).Font(Caption).ColorAndOpacity(Secondary).WrapTextAt(HistoryWidth-40).Text(FText::FromString(Summary))]];
        const auto Ask = [](const FConversation& Item)
        {
            return Item.Messages.FindByPredicate([&Item](const FMessage& M){ return M.Kind==TEXT("question") && !Item.Answered(M.Id); });
        };
        const auto Matches = [](const FConversation& Item, int32 Tab)
        {
            return !Tab || (Tab==1 ? Item.ToSend() : !Item.ToSend() && !Item.Settled());
        };
        auto Tabs = SNew(SHorizontalBox);
        Content->AddSlot().AutoHeight().Padding(0,8,0,0)
        [SNew(SBorder).BorderImage(&TabGroup).Padding(4)[Tabs]];
        const TCHAR* Names[] = {TEXT("All"), TEXT("To send"), TEXT("In progress")};
        int32 Totals[3] = {Drawings.Num(),0,0};
        for (const auto& Item : Conversations)
            for (int32 I=0; I<3; ++I) if (Matches(Item,I)) ++Totals[I];

        TSharedPtr<STextBlock> Labels[3];
        WinkPlacement::TabWidths Widths{};
        float TabGap = 0;
        for (int32 Fit=0; Fit<4; ++Fit)
        {
            StackedTabs = Fit==3;
            TabGap = Fit==0 ? 4.f : 2.f;
            float Minimum[3];
            for (int32 I=0; I<3; ++I)
            {
                const FString Title = FString::Printf(TEXT("%s%s%d"),Names[I],StackedTabs ? TEXT("\n") : TEXT(" · "),Totals[I]);
                Labels[I] = SNew(STextBlock).Justification(ETextJustify::Center)
                    .Font(Font(I==Filter ? TEXT("Inter-SemiBold.ttf") : TEXT("Inter-Medium.ttf"),Fit>=2 ? 13 : 14))
                    .ColorAndOpacity(I==Filter ? FLinearColor::White : Secondary).Text(FText::FromString(Title));
                Labels[I]->SlatePrepass(GetCachedGeometry().GetAccumulatedLayoutTransform().GetScale());
                Minimum[I] = FMath::Max(44.f,FMath::CeilToFloat(Labels[I]->GetDesiredSize().X)+(Fit==0 ? 16.f : 10.f));
            }
            Widths = WinkPlacement::InboxTabs(HistoryWidth-48-2*TabGap,Minimum[0],Minimum[1],Minimum[2]);
            if (Widths.Fits) break;
        }
        const float Sizes[] = {Widths.All,Widths.Send,Widths.Progress};
        for (int32 I=0; I<3; ++I)
        {
            const int32 Total = Totals[I];
            Tabs->AddSlot().FillWidth(Widths.Fits ? Sizes[I] : 1.f).Padding(0,0,I==2 ? 0 : TabGap,0)
            [
                SNew(SBox).HeightOverride(StackedTabs ? 40 : 36)
                [
                    SNew(SBorder).BorderImage(I==Filter ? &SelectedTab : FCoreStyle::Get().GetBrush("NoBrush")).Padding(0)
                    [
                        SNew(SButton).ButtonStyle(&TabStyle).ContentPadding(0).HAlign(HAlign_Center).VAlign(VAlign_Center)
                        .AccessibleText(FText::FromString(FString::Printf(TEXT("%s, %d%s"),Names[I],Total,I==Filter ? TEXT(", selected") : TEXT(""))))
                        .OnClicked(this,&SWinkDock::SelectFilter,I)
                        [SNew(SScaleBox).Stretch(EStretch::ScaleToFit).StretchDirection(EStretchDirection::DownOnly)[Labels[I].ToSharedRef()]]
                    ]
                ]
            ];
        }
        TArray<const FConversation*> Ordered;
        for (const auto& Key : FollowIds)
            if (const auto* Row = Conversations.FindByPredicate([&](const FConversation& Item){ return Item.Id==Key; })) Ordered.Add(Row);
        for (const auto& Row : Conversations) if (!FollowIds.Contains(Row.Id)) Ordered.Add(&Row);
        int32 Shown = 0;
        if (!Filter && !Drawings.IsEmpty())
        {
            List->AddSlot().Padding(0,0,0,8)
                [SNew(STextBlock).Font(Overline).ColorAndOpacity(Secondary).Text(FText::FromString(TEXT("DRAFTS")))];
            for (const auto& Drawing : Drawings)
            {
                const FString Title = Drawing.Text.TrimStartAndEnd().IsEmpty() ?
                    FString(Drawing.Root.IsEmpty() ? TEXT("Capture") : TEXT("Reply")) : Drawing.Text;
                List->AddSlot().Padding(0,Shown ? 8 : 0,0,0)
                [
                    SNew(SBorder).BorderImage(&RowSurface).Padding(0)
                    [
                        SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(12).HAlign(HAlign_Fill)
                        .AccessibleText(FText::FromString(TEXT("Open draft, ")+Title))
                        .OnClicked(this,&SWinkDock::ResumeDrawing,Drawing.Id)
                        [
                            SNew(SHorizontalBox)
                            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,10,0)
                            [SNew(SBox).WidthOverride(24).HeightOverride(24)[SNew(SImage).Image(CameraAccent.Get())]]
                            + SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
                            [SNew(STextBlock).Font(Body).ColorAndOpacity(InkColor).Text(FText::FromString(Title))
                                .OverflowPolicy(ETextOverflowPolicy::Ellipsis).Clipping(EWidgetClipping::ClipToBounds)]
                        ]
                    ]
                ];
                ++Shown;
            }
        }
        for (int32 Section=0;Section<4;++Section)
        {
        bool First=true;
        for (const auto* Row : Ordered)
        {
            const auto& Item = *Row;
            if (!Matches(Item,Filter)) continue;
            const auto* Prompt = Ask(Item);
            const int32 Group = FollowIds.Contains(Item.Id) ? 0 : Matches(Item,1) ? 1 : Matches(Item,2) ? 2 : 3;
            if (Group!=Section) continue;
            const float Spacing = !Shown ? 0 : First ? 16 : 8;
            const bool Heading = First && (Section==0 || Filter==0 || (Section==2 && Shown>0));
            if (Heading)
            {
                const TCHAR* Headings[] = {TEXT("FOLLOW-UPS"),TEXT("TO SEND"),TEXT("IN PROGRESS"),TEXT("DONE")};
                List->AddSlot().Padding(0,Spacing,0,8)
                    [SNew(SBox).HeightOverride(16).VAlign(VAlign_Center)
                        [SNew(STextBlock).Font(Overline).ColorAndOpacity(Secondary).Text(FText::FromString(Headings[Section]))]];
            }
            First=false;
            ++Shown;
            const bool Question = Prompt!=nullptr;
            const auto* Pending = Item.PendingMessage();
            const auto& Delivery = Pending ? Pending->Delivery : Item.Delivery;
            const auto& CurrentState = Pending ? Pending->State : Item.State;
            const bool Done = CurrentState == TEXT("done") && !Question;
            const FString Title = Item.Instruction.IsEmpty() ? TEXT("Attachment") :
                Item.Instruction.Replace(TEXT("\n"),TEXT(" ")).Replace(TEXT("\r"),TEXT(" "));
            FString Status = Prompt ? TEXT("Asks you: ")+Prompt->Text : Done ? (Item.Reply.IsEmpty() ? TEXT("Done, no reply") : TEXT("Reply ready")) :
                CurrentState==TEXT("cancelled") ? TEXT("Cancelled") : CurrentState==TEXT("failed") ? TEXT("Failed") :
                CurrentState==TEXT("pending") && (Pending || !Item.bDelivering) ? TEXT("To send") : TEXT("In progress");
            FDateTime Finished;
            if (Done && FDateTime::ParseIso8601(*Item.FinishedAt,Finished))
            {
                const int32 Minutes = FMath::Max(0,int32((FDateTime::UtcNow()-Finished).GetTotalMinutes()));
                Status += Minutes<1 ? TEXT(" · just\u00a0now") : FString::Printf(TEXT(" · %d %s"), Minutes<60 ? Minutes : Minutes/60, Minutes<60 ? TEXT("min ago") : TEXT("h ago"));
            }
            auto BadgeIcon = SNew(SOverlay);
            if (Question)
                BadgeIcon->AddSlot().HAlign(HAlign_Center).VAlign(VAlign_Center)
                    [SNew(STextBlock).Font(Font(TEXT("SpaceGrotesk-Bold.ttf"),18)).ColorAndOpacity(InkColor).Text(FText::FromString(TEXT("?")))];
            else BadgeIcon->AddSlot().HAlign(HAlign_Center).VAlign(VAlign_Center)
                [SNew(SBox).WidthOverride(18).HeightOverride(18)[SNew(SImage).Image(Done ? CheckLight.Get() : Chat.Get())]];
            const bool CanTick = !Question && Group==0 && Item.Settled();
            auto Leading = SNew(SBox).WidthOverride(32).HeightOverride(32);
            if (CanTick) Leading->SetContent(TickButton(Item,true));
            else Leading->SetContent(SNew(SBorder).BorderImage(Question ? &QuestionBadge : Done ? &DoneBadge : &Outline).Padding(0)[BadgeIcon]);
            const auto Label = FText::FromString(Title + TEXT(", ") + Status +
                (Delivery.Detail.IsEmpty() ? FString() : TEXT(", ") + Delivery.Detail));
            List->AddSlot().Padding(0,Heading ? 0 : Spacing,0,0)
            [QueueRow(Item,Label,
                SNew(SHorizontalBox)
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(0,0,12,0)
                [Leading]
                + SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center).Padding(0,Baseline,0,-Baseline)
                [
                    SNew(SVerticalBox)
                    + SVerticalBox::Slot().AutoHeight()
                    [SNew(SBox).MinDesiredHeight(20).VAlign(VAlign_Center)
                        [SNew(STextBlock).Font(Medium).ColorAndOpacity(InkColor).OverflowPolicy(ETextOverflowPolicy::Ellipsis)
                            .Clipping(EWidgetClipping::ClipToBounds).Text(FText::FromString(Title))]]
                    + SVerticalBox::Slot().AutoHeight().Padding(0,4,0,0)
                    [SNew(SBox).MinDesiredHeight(18).VAlign(VAlign_Center)
                        [SNew(STextBlock).Font(Caption).ColorAndOpacity(Secondary).LineHeightPercentage(1.125f)
                            .AutoWrapText(true).Text(FText::FromString(Status))]]
                ]
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center).Padding(12,Baseline,0,-Baseline)
                [SNew(STextBlock).Visibility(Done && !Item.Reply.IsEmpty() ? EVisibility::Visible : EVisibility::Collapsed)
                    .Font(OptionFont).ColorAndOpacity(Color(200,30,99)).Text(FText::FromString(TEXT("View")))])];
            if (!Delivery.Detail.IsEmpty())
                List->AddSlot().Padding(12,0,12,10)[DeliveryRow(Delivery)];
        }
        }
        if (!Shown) List->AddSlot().HAlign(HAlign_Center).Padding(0,24,0,4)
            [SNew(STextBlock).Font(Caption).ColorAndOpacity(Secondary).Text(FText::FromString(TEXT("Nothing in the queue")))];
    }
    if (!Thread) List->AddSlot()[SNew(SBox).HeightOverride(20)];
    // Reserve room for a two-row choice prompt in a short game viewport.
    const bool ShortPrompt = Thread && HistoryHeight<360 && Thread->Messages.ContainsByPredicate(
        [](const FMessage& Item){ return Item.Kind == TEXT("question"); });
    const float Gap = Thread ? (Compact ? 2 : ShortPrompt ? 6 : 16) : 8;
    const float Edge = Thread ? (Compact || ShortPrompt ? 4 : 20) : 20;
    const float Fixed = Thread ? 32 + 2*Edge + 36 + Gap + (Input ? Gap : 0) : 136.f + (StackedTabs ? 4 : 0) + (NoticeBox ? 8 : 0);
    const auto Limit = [this,Fixed,Input,NoticeBox]()
    {
        const float ComposerHeight = Input ? float(Input->GetDesiredSize().Y) : 0.f;
        return FOptionalSize(FMath::Max(44.f,HistoryHeight-Fixed-ComposerHeight-(NoticeBox ? float(NoticeBox->GetDesiredSize().Y) : 0.f)));
    };
    Content->AddSlot().AutoHeight().Padding(0,Gap,0,0)
        [SNew(SBox).MaxDesiredHeight_Lambda(Limit)[List]];
    const auto Before = History.Pin();
    const int32 Count = Thread ? Thread->Messages.Num() + !Thread->Reply.IsEmpty() : Filter;
    const FString Tail = Thread && !Thread->Messages.IsEmpty() ? Thread->Messages.Last().Id : FString();
    bAlignHistory = false;
    if (Before && HistoryRoot==ThreadId && HistoryCount==Count && HistoryTail==Tail)
        List->SetScrollOffset(Before->GetScrollOffset());
    else if (Thread) { List->ScrollToEnd(); bAlignHistory = true; }
    if (bAnimateList) FadeIn(List,Thread ? .15f : .2f);
    bAnimateList = false;
    History = List;
    HistoryRoot = ThreadId;
    HistoryCount = Count;
    HistoryTail = Tail;
    if (Input) Content->AddSlot().AutoHeight().Padding(0,Gap,0,0)[Input.ToSharedRef()];
    const auto Panel = SNew(SOverlay);
    if (!Thread)
    {
        PrepareInboxShadow();
        if (InboxShadow)
            Panel->AddSlot().Padding(-ShadowExtent,ShadowDrop-ShadowExtent,-ShadowExtent,-ShadowExtent-ShadowDrop)
                [SNew(SImage).Image(InboxShadow.Get()).DesiredSizeOverride(FVector2D::ZeroVector).Visibility(EVisibility::HitTestInvisible)];
    }
    Panel->AddSlot()[SNew(SBorder).BorderImage(&Card)
        .Padding(Thread ? FMargin(Compact ? Edge : ThreadInset,Edge) : FMargin(20,20,20,0))[Content]];
    InboxBox->SetContent(SNew(SBox).WidthOverride(HistoryWidth)[Panel]);
    if (RestoreEdit && EditField) FSlateApplication::Get().SetKeyboardFocus(EditField,EFocusCause::SetDirectly);
    if (!EditField && !EditTarget.IsEmpty() && PendingVerb!=TEXT("rewrite"))
    {
        ClearEdit();
        bInboxDirty = true;
    }
    if (Restore && FollowUp && SendingThread.IsEmpty())
        FSlateApplication::Get().SetKeyboardFocus(FollowUp, EFocusCause::SetDirectly);
}
#endif
