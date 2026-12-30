#include "SWinkDock.h"
#if WINK_DEVELOPMENT
#include "HAL/FileManager.h"
#include "Misc/FileHelper.h"
#include "Misc/Paths.h"

namespace
{
    bool HasResult(const FString& State)
    {
        return State==TEXT("done") || State==TEXT("failed") || State==TEXT("cancelled");
    }
}

TSet<FString> SWinkDock::FConversation::News() const
{
    TSet<FString> Items;
    if (HasResult(State)) Items.Add(TEXT("end:")+Id);
    for (const auto& Message : Messages)
    {
        if (Message.Kind==TEXT("step")) continue;
        const bool Sent = Message.Kind==TEXT("outgoing");
        Items.Add((Sent ? TEXT("message:") : TEXT("entry:"))+Message.Id);
        if (Sent && HasResult(Message.State)) Items.Add(TEXT("end:")+Message.Id);
    }
    return Items;
}

void SWinkDock::ReadResolutions()
{
    if (ResolvedChannel==ChannelID) return;
    ResolvedChannel = ChannelID;
    Resolved.Reset();
    Ticked.Empty();
    ResolutionFile.Empty();
    if (ChannelID.IsEmpty() || Session.LocalFolder.IsEmpty()) return;
    // Keep only identifiers, scoped to this game, relay and channel.
    ResolutionFile = FPaths::Combine(Session.LocalFolder,TEXT("resolved-")+FMD5::HashAnsiString(*ChannelID)+TEXT(".txt"));
    TArray<FString> Lines;
    if (!FFileHelper::LoadFileToStringArray(Lines,*ResolutionFile)) return;
    for (const auto& Line : Lines)
    {
        FString Id, Key;
        if (Line.Split(TEXT("\t"),&Id,&Key)) Resolved.FindOrAdd(Id).Add(Key);
    }
}

void SWinkDock::OrderThreads()
{
    ReadResolutions();
    FollowIds.Reset();
    ThreadOrder.Reset();
    TMap<FString,FString> Latest;
    TSet<FString> Asking;
    for (const auto& Row : Conversations)
    {
        if (Row.ToSend()) continue;
        bool Spoken = false;
        FString Last;
        for (const auto& M : Row.Messages)
        {
            if (M.Kind==TEXT("question") && !Row.Answered(M.Id)) Asking.Add(Row.Id);
            Spoken |= M.Kind==TEXT("question") || M.Kind==TEXT("note") || M.Kind==TEXT("outgoing");
            if (Last < M.Id) Last = M.Id;
        }
        if (!Spoken) continue;
        const auto* Seen = Resolved.Find(Row.Id);
        if (Seen && Row.News().Difference(*Seen).IsEmpty()) continue;
        FollowIds.Add(Row.Id);
        Latest.Add(Row.Id,Last);
    }
    FollowIds.StableSort([&](const FString& A,const FString& B)
    {
        if (Asking.Contains(A)!=Asking.Contains(B)) return Asking.Contains(A);
        return Latest[A]>Latest[B];
    });
    ThreadOrder = FollowIds;
    for (bool Finished : {false,true})
        for (const auto& Row : Conversations)
            if (!Row.ToSend() && !Latest.Contains(Row.Id) && Row.Settled()==Finished) ThreadOrder.Add(Row.Id);
}

FReply SWinkDock::Resolve(FString Id)
{
    if (!Ticked.IsEmpty() || !bPaired || !FollowIds.Contains(Id)) return FReply::Handled();
    for (const auto& Row : Conversations)
    {
        if (Row.Id!=Id || !Row.Settled()) continue;
        Resolved.Add(Id,Row.News());
        if (!ResolutionFile.IsEmpty())
        {
            FString Lines;
            for (const auto& Pair : Resolved)
                for (const auto& Key : Pair.Value)
                    Lines += Pair.Key+TEXT("\t")+Key+TEXT("\n");
            const FString Temp = ResolutionFile+TEXT(".tmp");
            if (!FFileHelper::SaveStringToFile(Lines,*Temp,FFileHelper::EEncodingOptions::ForceUTF8WithoutBOM) ||
                !IFileManager::Get().Move(*ResolutionFile,*Temp))
            {
                Resolved.Remove(Id);
                ActionNotice = TEXT("Could not save this follow-up.");
                bInboxDirty = true;
                return FReply::Handled();
            }
        }
        if (ThreadId==Id)
        {
            Ticked = Id;
            TickDeadline = FPlatformTime::Seconds()+0.3;
            NextFollow = FollowIds;
        }
        else bAnimateList = true;
        bInboxDirty = true;
        break;
    }
    return FReply::Handled();
}

void SWinkDock::FinishResolution()
{
    if (Ticked.IsEmpty() || FPlatformTime::Seconds()<TickDeadline) return;
    const FString Previous = Ticked;
    Ticked.Empty();
    if (ThreadId!=Previous || !bAccount || !bPaired) return;
    OrderThreads();
    for (int32 I=NextFollow.IndexOfByKey(Previous)+1; I<NextFollow.Num(); ++I)
        if (FollowIds.Contains(NextFollow[I])) { SelectThread(NextFollow[I]); return; }
    SelectThread(FollowIds.IsEmpty() ? FString() : FollowIds[0]);
}

TSharedRef<SWidget> SWinkDock::TickButton(const FConversation& Item,bool InQueue)
{
    const bool Checked = Ticked==Item.Id;
    const bool Done = Item.State==TEXT("done");
    auto Face = SNew(SOverlay);
    Face->AddSlot()[SNew(SBorder).BorderImage(Checked ? &DoneBadge : &ResolveRing).Padding(7)
        [SNew(SImage).Visibility(Visible(Checked)).Image(CheckLight.Get())]];
    if (Checked) FadeIn(Face,.15f);
    if (InQueue)
        Face->AddSlot().HAlign(HAlign_Right).VAlign(VAlign_Bottom).Padding(0,0,-7,-7)
        [SNew(SBox).WidthOverride(20).HeightOverride(20)
            [SNew(SBorder).BorderImage(Done ? &SuccessRing : &FailureRing).Padding(5)
                [SNew(SImage).Image(Done ? TickIcon.Get() : Alert.Get())]]];
    const FString Name = InQueue ? (Done ? TEXT("Mark as resolved, handled") : TEXT("Mark as resolved, could not be completed")) : TEXT("Mark as resolved");
    return SNew(SBox).WidthOverride(32).HeightOverride(32)
        [SNew(SButton).ButtonStyle(&TabStyle).ContentPadding(0).AccessibleText(FText::FromString(Name))
            .Visibility(Checked ? EVisibility::HitTestInvisible : EVisibility::Visible).OnClicked(this,&SWinkDock::Resolve,Item.Id)[Face]];
}
#endif
