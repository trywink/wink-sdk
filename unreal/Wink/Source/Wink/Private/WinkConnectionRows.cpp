#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "Internationalization/Internationalization.h"
#include "HAL/PlatformApplicationMisc.h"
#include "WinkConnectionPath.h"

FReply SWinkDock::ShowPlans()
{
    // Match the fixed SDK destination. Never accept a URL from a message or relay.
    if (bAccount && bPaired && Is(Mode::Writing))
        FPlatformProcess::LaunchURL(TEXT("https://trywink.dev/"), nullptr, nullptr);
    return FReply::Handled();
}

FReply SWinkDock::TestRoundTrip()
{
    if (!CanEcho()) return FReply::Handled();
    bEchoBusy = Session.Echo() == 1;
    bEchoAvailable = false;
    EchoResult = bEchoBusy ? FString() : FString(TEXT("Test unavailable."));
    return FReply::Handled();
}

void SWinkDock::UpdateEcho(const FString& State, const FString& Stamp)
{
    bEchoAvailable = State == TEXT("available");
    bEchoBusy = State == TEXT("checking") || State == TEXT("queued") || State == TEXT("received");
    if (bEchoBusy) EchoResult.Empty();
    else if (State == TEXT("confirmed"))
    {
        FDateTime When;
        EchoResult = TEXT("Confirmed");
        if (FDateTime::ParseIso8601(*Stamp,When))
            EchoResult += TEXT(" · ") + FText::AsTime(When,EDateTimeStyle::Medium).ToString();
    }
    else if (State == TEXT("timeout")) EchoResult = TEXT("No reply received.");
    else if (State == TEXT("failed")) EchoResult = TEXT("Test failed.");
}

FReply SWinkDock::CopyIdentifier(int32 Index)
{
    if (!bPaired || !bAccount || !bDetails || !Is(Mode::Writing) || (Index!=0 && Index!=1)) return FReply::Handled();
    const FString& Text = Index ? DeviceID : ChannelID;
    if (!Text.IsEmpty())
    {
        FPlatformApplicationMisc::ClipboardCopy(*Text);
        IdentifierCopied[Index] = FPlatformTime::Seconds()+1.5;
    }
    return FReply::Handled();
}

TSharedRef<SWidget> SWinkDock::ConnectionRows()
{
    const auto Body = Font(TEXT("Inter-Regular.ttf"),17);
    const auto Small = Font(TEXT("Inter-Regular.ttf"),15);
    const auto Heading = Font(TEXT("Inter-SemiBold.ttf"),16);
    const auto Muted = Color(113,113,120);
    auto Rows = SNew(SVerticalBox);
    auto Plan = SNew(SVerticalBox);
    auto Limits = SNew(SVerticalBox).Visibility_Lambda([this]{ bool Low; return Visible(bPaired && !Quota(Low).IsEmpty()); });
    Limits->AddSlot().AutoHeight().Padding(20,0,20,2)
    [
        SNew(SHorizontalBox)
        + SHorizontalBox::Slot().FillWidth(1).VAlign(VAlign_Center)
            [SNew(STextBlock).Font(Heading).ColorAndOpacity(Muted).Text(FText::FromString(TEXT("Plan Limits")))]
        + SHorizontalBox::Slot().AutoWidth()
            [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(0,10)).OnClicked(this,&SWinkDock::ShowPlans)
                .AccessibleText(FText::FromString(TEXT("Upgrade")))
                [SNew(STextBlock).Font(Font(TEXT("Inter-Medium.ttf"),15)).ColorAndOpacity(Color(200,30,99))
                    .Text(FText::FromString(TEXT("Upgrade")))]]
    ];
    for (int32 Index=0; Index<2; ++Index)
    {
        auto Values = [this,Index]{
            FString Used, Total;
            (Index ? Messages : Media).Split(TEXT("/"),&Used,&Total);
            const int64 Limit = FMath::Max<int64>(1,FCString::Atoi64(*Total));
            return TPair<int64,int64>(FMath::Max<int64>(0,Limit-FCString::Atoi64(*Used)),Limit);
        };
        Plan->AddSlot().AutoHeight().Padding(0,Index ? 14 : 0,0,10)
        [
            SNew(SHorizontalBox)
            .AccessibleText_Lambda([Index,Values]{
                const auto Pair = Values();
                return FText::FromString(FString::Printf(TEXT("%s, %d of %d remaining"), Index ? TEXT("Text only") : TEXT("Media"), int32(Pair.Key),int32(Pair.Value)));
            })
            + SHorizontalBox::Slot().AutoWidth()
                [SNew(STextBlock).Font(Body).ColorAndOpacity(InkColor).Text(FText::FromString(Index ? TEXT("Text only") : TEXT("Media")))]
            + SHorizontalBox::Slot().FillWidth(1).HAlign(HAlign_Right)
                [SNew(STextBlock).Font(Font(TEXT("Inter-SemiBold.ttf"),15)).ColorAndOpacity(Color(94,94,96)).Text_Lambda([Values]{
                    const auto Pair = Values();
                    return FText::FromString(FString::Printf(TEXT("%d of %d remaining"),int32(Pair.Key),int32(Pair.Value)));
                })]
        ];
        Plan->AddSlot().AutoHeight()
        [
            SNew(SBox).HeightOverride(8)
            [
                SNew(SOverlay)
                + SOverlay::Slot()[SNew(SBorder).BorderImage(&QuotaTrack).Padding(0)]
                + SOverlay::Slot().HAlign(HAlign_Left)
                    [SNew(SBox).WidthOverride_Lambda([Values]{
                        const auto Pair = Values();
                        return FOptionalSize(360.f * float(Pair.Key) / float(Pair.Value));
                    })[SNew(SBorder).BorderImage(&QuotaFill).Padding(0)]]
            ]
        ];
    }
    Plan->AddSlot().AutoHeight().Padding(0,14,0,0)
        [SNew(STextBlock).Font(Font(TEXT("Inter-Regular.ttf"),13)).ColorAndOpacity(Muted).Text_Lambda([this]{
            FDateTime End;
            return FDateTime::ParseIso8601(*ResetAt,End) ? FText::FromString(TEXT("Resets ") +
                FText::AsDateTime(End,TEXT("EEE"),FString(),FInternationalization::Get().GetCulture(TEXT("en"))).ToString() + TEXT(" ") + FText::AsTime(End,EDateTimeStyle::Short).ToString()) : FText::GetEmpty();
        })];
    Limits->AddSlot().AutoHeight()[SNew(SBorder).BorderImage(&SheetGroup).Padding(20,20)[Plan]];
    Limits->AddSlot().AutoHeight().Padding(20,8,0,10)
        [SNew(STextBlock).Font(Font(TEXT("Inter-Regular.ttf"),13)).ColorAndOpacity(Muted)
            .Text(FText::FromString(TEXT("Shared across all projects and devices.")))];
    Rows->AddSlot().AutoHeight()[Limits];
    auto Peers = SNew(SVerticalBox);
    Rows->AddSlot().AutoHeight().Padding(20,6,0,9)
        [SNew(STextBlock).Font(Heading).ColorAndOpacity(Muted).Text(FText::FromString(TEXT("Connection")))];
    Rows->AddSlot().AutoHeight()[SNew(SBorder).BorderImage(&SheetGroup).Padding(20,0)[Peers]];
    auto Peer = [this](int32 Index)
    {
        if (bBlocked) return FString(Index ? TEXT("Unknown") : TEXT("Offline"));
        if (!Index)
        {
            if (bOutdated) return FString(TEXT("Update needed"));
            if (Activity == TEXT("resting")) return InboxNotice();
            if (Activity == TEXT("checking")) return FString(TEXT("Connecting…"));
            return FString(Activity == TEXT("live") ? TEXT("Connected") : TEXT("Offline"));
        }
        const bool Verified = Light==TEXT("green") || Light==TEXT("yellow") || Light==TEXT("echo") || Light==TEXT("waitingForStatus");
        if (Index==1) return FString(Verified ? TEXT("Verified") : Light==TEXT("orange") ? TEXT("Disconnected") : TEXT("Unknown"));
        if (Light==TEXT("green")) return AgentName.IsEmpty() ? FString(TEXT("Available")) : AgentName;
        if (Light==TEXT("echo")) return FString(TEXT("Echo · no AI"));
        return FString(Light==TEXT("yellow") ? TEXT("No agent") : TEXT("Unknown"));
    };
    for (int32 Index=0; Index<3; ++Index)
    {
        if (Index) Peers->AddSlot().AutoHeight()[SNew(SBox).HeightOverride(1)[SNew(SBorder).BorderImage(&SheetRule).Padding(0)]];
        Peers->AddSlot().AutoHeight()
        [
            SNew(SBox).MinDesiredHeight_Lambda([this]{ return FOptionalSize(Room()<400 ? 37.f : 51.f); })
            .AccessibleText_Lambda([Peer,Index]{
                return FText::FromString(FString(!Index ? TEXT("Wink Cloud, ") : Index==1 ? TEXT("Computer, ") : TEXT("Agent, ")) + Peer(Index));
            })
            [
                SNew(SHorizontalBox)
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                [SNew(STextBlock).ColorAndOpacity(InkColor).Font(Body)
                    .Text(FText::FromString(!Index ? TEXT("Wink Cloud") : Index==1 ? TEXT("Computer") : TEXT("Agent")))]
                + SHorizontalBox::Slot().FillWidth(1).HAlign(HAlign_Right).VAlign(VAlign_Center).Padding(10,0)
                [SNew(STextBlock).ColorAndOpacity(Muted).Font(Small).WrapTextAt(236).Justification(ETextJustify::Right)
                    .Text_Lambda([Peer,Index]{ return FText::FromString(Peer(Index)); })]
                + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                [SNew(SBox).WidthOverride(9).HeightOverride(9)
                    [SNew(SBorder).BorderImage(&Dot).Padding(0).BorderBackgroundColor_Lambda([this,Index]{
                        const auto Nodes = WinkConnection::Path(TCHAR_TO_UTF8(*Activity),TCHAR_TO_UTF8(*Light),bOutdated);
                        const auto State = !Index ? Nodes.Cloud : Index==1 ? Nodes.Computer : Nodes.Agent;
                        const bool Good = State==WinkConnection::State::Online || State==WinkConnection::State::Ready;
                        const bool Off = bBlocked ? Index==0 : State==WinkConnection::State::Offline ||
                            (!Index && State==WinkConnection::State::Unknown);
                        return FSlateColor(Off ? Color(120,116,112) : !bBlocked && Good ? Color(25,145,86) : Color(217,119,6));
                    })]]
            ]
        ];
    }
    Peers->AddSlot().AutoHeight()
        [SNew(SBox).HeightOverride(1).Visibility_Lambda([this]{ return Visible(bBlocked); })[SNew(SBorder).BorderImage(&SheetRule).Padding(0)]];
    Peers->AddSlot().AutoHeight()
    [
        SNew(SBox).MinDesiredHeight_Lambda([this]{ return FOptionalSize(Room()<400 ? 39.f : 51.f); }).VAlign(VAlign_Center)
        .Visibility_Lambda([this]{ return Visible(bBlocked); })
        [SNew(STextBlock).Font(Body).ColorAndOpacity(InkColor).WrapTextAt(354).Text_Lambda([this]{
            FDateTime End;
            if (!FDateTime::ParseIso8601(*BlockedUntil,End)) return FText::FromString(TEXT("Blocked"));
            return FText::FromString(TEXT("Blocked until ") + FText::AsDate(End,EDateTimeStyle::Medium,FString(),FInternationalization::Get().GetCulture(TEXT("en"))).ToString() + TEXT(" ") + FText::AsTime(End,EDateTimeStyle::Short).ToString());
        })]
    ];
    Rows->AddSlot().AutoHeight().Padding(20,19,0,9)
        [SNew(STextBlock).Font(Heading).ColorAndOpacity(Muted).Visibility_Lambda([this]{ return Visible(bPaired); })
            .Text_Lambda([this]{ return FText::FromString(AccountAlias.IsEmpty() ? FString(TEXT("Account")) : TEXT("Account · ") + AccountAlias); }).WrapTextAt(396)];
    auto Identity = SNew(SVerticalBox);
    Rows->AddSlot().AutoHeight()
        [SNew(SBorder).BorderImage(&SheetGroup).Padding(20,10)
            .Visibility_Lambda([this]{ return Visible(bPaired && (!ChannelID.IsEmpty() || !DeviceID.IsEmpty() || DeviceRevision>=0)); })[Identity]];
    for (int32 Index=0; Index<2; ++Index)
    {
        const TCHAR* Label = Index ? TEXT("Copy device ID") : TEXT("Copy project ID");
        if (Index)
            Identity->AddSlot().AutoHeight()
                [SNew(SBox).HeightOverride(1).Visibility_Lambda([this]{ return Visible(bPaired && !ChannelID.IsEmpty() && !DeviceID.IsEmpty()); })
                    [SNew(SBorder).BorderImage(&SheetRule).Padding(0)]];
        Identity->AddSlot().AutoHeight().Padding(0,Index ? 16 : 8,0,Index ? 0 : 18)
        [
            SNew(SHorizontalBox).Visibility_Lambda([this,Index]{ return Visible(bPaired && !(Index ? DeviceID : ChannelID).IsEmpty()); })
            + SHorizontalBox::Slot().AutoWidth().VAlign(VAlign_Center)
                [SNew(STextBlock).Font(Body).ColorAndOpacity(InkColor)
                    .Text(FText::FromString(Index ? TEXT("Device ID") : TEXT("Project")))]
            + SHorizontalBox::Slot().FillWidth(1).HAlign(HAlign_Right).VAlign(VAlign_Center)
                [SNew(STextBlock).Font(Small).ColorAndOpacity(Muted)
                    .Text_Lambda([this,Index]{ return FText::FromString(bPaired && !Index ? ChannelID.Left(8) : FString()); })]
            + SHorizontalBox::Slot().AutoWidth()
                [SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(9).IsFocusable(true)
                    .AccessibleText_Lambda([this,Index,Label]{ return FText::FromString(FPlatformTime::Seconds()<IdentifierCopied[Index] ? TEXT("Copied") : Label); })
                    .ToolTipText_Lambda([this,Index,Label]{ return FText::FromString(FPlatformTime::Seconds()<IdentifierCopied[Index] ? TEXT("Copied") : Label); })
                    .OnClicked(this,&SWinkDock::CopyIdentifier,Index)
                    [SNew(SBox).WidthOverride(18).HeightOverride(18)
                        [SNew(SImage).Image_Lambda([this,Index]{
                            return FPlatformTime::Seconds()<IdentifierCopied[Index] ? CheckAccent.Get() : CopyAccent.Get();
                        })]]]
        ];
    }
    Identity->AddSlot().AutoHeight()
        [SNew(STextBlock).Font(Small).ColorAndOpacity(Muted).WrapTextAt(354).Margin(FMargin(0,0,0,18))
            .Visibility_Lambda([this]{ return Visible(bPaired && !DeviceID.IsEmpty()); })
            .Text_Lambda([this]{ return FText::FromString(bPaired ? DeviceID : FString()); })];
    Identity->AddSlot().AutoHeight().Padding(0,4)
            [
                SNew(SHorizontalBox).Visibility_Lambda([this]{ return Visible(bPaired && Session.Alias && DeviceRevision>=0); })
                + SHorizontalBox::Slot().FillWidth(1)
                [
                    SAssignNew(AliasBox, SEditableTextBox).Style(&TextStyle).Font(Font(TEXT("Inter-Regular.ttf"),16))
                    .HintText(FText::FromString(TEXT("Device name")))
                    .IsEnabled_Lambda([this]{ return !bRenaming; })
                    .ForegroundColor(InkColor).FocusedForegroundColor(InkColor).BackgroundColor(FLinearColor::White)
                ]
                + SHorizontalBox::Slot().AutoWidth()
                [
                    SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(10).OnClicked(this,&SWinkDock::Rename)
                    .IsEnabled_Lambda([this]{ return !bRenaming && AliasBox->GetText().ToString()!=DeviceAlias; })
                    [SNew(STextBlock).Font(Font(TEXT("Inter-SemiBold.ttf"),16)).ColorAndOpacity(InkColor)
                        .Text(FText::FromString(TEXT("Save")))]
                ]
            ];
    Rows->AddSlot().AutoHeight().Padding(20,8,20,0)
        [SNew(STextBlock).Font(Small).ColorAndOpacity(Muted).WrapTextAt(354)
            .Visibility_Lambda([this]{ return Visible(bOutdated && bPaired); })
            .Text(FText::FromString(TEXT("This app has an older version of Wink that Wink Cloud no longer takes. Update the app.")))];
    Rows->AddSlot().AutoHeight().Padding(20,19,0,9)
        [SNew(STextBlock).Font(Heading).ColorAndOpacity(Muted).Text(FText::FromString(TEXT("Test")))];
    const auto Accent = Color(200,30,99);
    Rows->AddSlot().AutoHeight()
    [
        SNew(SBorder).BorderImage(&SheetGroup).Padding(20,0)
        [
            SNew(SVerticalBox)
            + SVerticalBox::Slot().AutoHeight()
            [
                SNew(STextBlock).Font(Small).ColorAndOpacity(Muted).Margin(FMargin(0,12,0,4))
                .Visibility_Lambda([this]{ return Visible(bPaired && !SignedAt.IsEmpty()); })
                .Text_Lambda([this]{
                    FDateTime When;
                    if (!FDateTime::ParseIso8601(*SignedAt,When)) return FText::GetEmpty();
                    const int64 Age = FMath::Max<int64>(0,int64((FDateTime::UtcNow()-When).GetTotalSeconds()));
                    const int32 Unit = Age>=86400 ? 86400 : Age>=3600 ? 3600 : Age>=60 ? 60 : 1;
                    const TCHAR* Name = Unit==86400 ? TEXT("day") : Unit==3600 ? TEXT("hour") : Unit==60 ? TEXT("minute") : TEXT("second");
                    return FText::FromString(FString::Printf(TEXT("Last signed signal · %d %s%s ago"),int32(Age/Unit),Name,
                        Age/Unit==1 ? TEXT("") : TEXT("s")));
                })
            ]
            + SVerticalBox::Slot().AutoHeight()
            [
                SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(0,15)).OnClicked(this,&SWinkDock::Proceed)
                .IsEnabled_Lambda([this]{ return (bPaired || bBlocked) && Notice != TEXT("Refreshing…"); })
                .AccessibleText(FText::FromString(TEXT("Check Wink Cloud")))
                [SNew(STextBlock).Font(Body).ColorAndOpacity(Accent).Text(FText::FromString(TEXT("Check Wink Cloud")))]
            ]
            + SVerticalBox::Slot().AutoHeight()
                [SNew(SBox).HeightOverride(1)[SNew(SBorder).BorderImage(&SheetRule).Padding(0)]]
            + SVerticalBox::Slot().AutoHeight()
            [
                SNew(SButton).ButtonStyle(&ButtonStyle).ContentPadding(FMargin(0,15)).OnClicked(this,&SWinkDock::TestRoundTrip)
                .IsEnabled(this,&SWinkDock::CanEcho).AccessibleText(FText::FromString(TEXT("Test round trip")))
                [SNew(STextBlock).Font(Body).ColorAndOpacity_Lambda([this,Accent]{ return FSlateColor(CanEcho() ? Accent : Color(133,133,141)); })
                    .Text_Lambda([this]{ return FText::FromString(bEchoBusy ? TEXT("Waiting for a reply…") : TEXT("Test round trip")); })]
            ]
            + SVerticalBox::Slot().AutoHeight()
                [SNew(STextBlock).Font(Small).ColorAndOpacity(Muted).Margin(FMargin(0,0,0,10))
                    .Visibility_Lambda([this]{ return Visible(bPaired && !EchoResult.IsEmpty()); })
                    .Text_Lambda([this]{ return FText::FromString(EchoResult); })]
        ]
    ];
    Rows->AddSlot().AutoHeight().Padding(20,6)
        [SNew(STextBlock).Font(Font(TEXT("Inter-Regular.ttf"),13)).ColorAndOpacity(Muted).WrapTextAt(354)
            .Text(FText::FromString(TEXT("The test sends a control message to Echo on your computer without screenshots or files.")))];
    return SNew(SBox).Visibility_Lambda([this]{ return Visible(bPaired || bBlocked); })
        .MaxDesiredHeight_Lambda([this]{ return FOptionalSize(FMath::Max(108.f,Room()-154.f)); })
        [SAssignNew(ConnectionScroll,SScrollBox).Style(&HistoryStyle).ScrollBarVisibility(EVisibility::Collapsed).ScrollBarThickness(FVector2D(0,0)).ScrollBarPadding(FMargin(0))
            + SScrollBox::Slot()[Rows]];
}
#endif
