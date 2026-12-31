#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "IImageWrapper.h"
#include "IImageWrapperModule.h"
#include "Serialization/MemoryReader.h"
#include "Serialization/MemoryWriter.h"

namespace
{
    constexpr int32 DrawingLimit = 64 * 1024 * 1024;
    constexpr uint32 DrawingVersion = 0x57444B01;

    // Check each length before allocating, including for a truncated archive.
    bool DrawingBytes(FArchive& Ar, TArray<uint8>& Bytes, int32 Limit)
    {
        int32 Size = Bytes.Num();
        Ar << Size;
        if (Ar.IsError() || Size < 0 || Size > Limit ||
            (Ar.IsLoading() && Size > Ar.TotalSize()-Ar.Tell())) return false;
        if (Ar.IsLoading()) Bytes.SetNumUninitialized(Size);
        if (Size) Ar.Serialize(Bytes.GetData(),Size);
        return !Ar.IsError();
    }

    bool DrawingText(FArchive& Ar, FString& Value)
    {
        TArray<uint8> Bytes;
        if (Ar.IsSaving())
        {
            FTCHARToUTF8 Utf8(*Value);
            Bytes.Append(reinterpret_cast<const uint8*>(Utf8.Get()),Utf8.Length());
        }
        if (!DrawingBytes(Ar,Bytes,1000000)) return false;
        if (Ar.IsLoading())
        {
            Value.Empty();
            if (Bytes.Num())
            {
                FUTF8ToTCHAR Decoded(reinterpret_cast<const ANSICHAR*>(Bytes.GetData()),Bytes.Num());
                Value = FString(Decoded.Length(),Decoded.Get());
                if (FCString::Strlen(*Value)!=Value.Len()) return false;
            }
        }
        return true;
    }
}

bool SWinkDock::FSavedDrawing::Serialize(FArchive& Ar)
{
    Ar << Id;
    return !Ar.IsError() && Id.IsValid() && DrawingText(Ar,Root) && DrawingText(Ar,Question) &&
        DrawingText(Ar,Text) && DrawingBytes(Ar,Image,5000000) && !Image.IsEmpty() &&
        DrawingBytes(Ar,Audio,1000000);
}

bool SWinkDock::LoadDrawings()
{
    if (!Session.DraftsRead || !Session.DraftsWrite) return !Session.DraftsRead && !Session.DraftsWrite;
    const int32 Size = Session.DraftsRead(nullptr,0);
    if (Size < 0 || Size > DrawingLimit) return false;
    TArray<FSavedDrawing> Loaded;
    if (Size)
    {
        TArray<uint8> Bytes;
        Bytes.SetNumUninitialized(Size);
        if (Session.DraftsRead(Bytes.GetData(),Size)!=Size) return false;
        FMemoryReader Reader(Bytes);
        uint32 Version = 0;
        Reader << Version;
        if (Version!=DrawingVersion) return false;
        while (Reader.Tell()<Size)
        {
            if (Loaded.Num()>=4096 || !Loaded.AddDefaulted_GetRef().Serialize(Reader)) return false;
        }
    }
    Drawings = MoveTemp(Loaded);
    return true;
}

bool SWinkDock::SaveDrawings(TArray<FSavedDrawing>& Cards)
{
    if (!Session.DraftsRead && !Session.DraftsWrite) return Cards.Num()<=4096;
    if (!bArchiveReady || !Session.DraftsWrite || Cards.Num()>4096) return false;
    TArray<uint8> Bytes;
    if (!Cards.IsEmpty())
    {
        FMemoryWriter Writer(Bytes);
        uint32 Version = DrawingVersion;
        Writer << Version;
        for (auto& Item : Cards)
            if (!Item.Serialize(Writer) || Bytes.Num()>DrawingLimit) return false;
    }
    return Session.DraftsWrite(Bytes.GetData(),Bytes.Num())==1;
}

void SWinkDock::ClearCard()
{
    ResumedDrawing.Invalidate();
    bQueuedDrawing = false;
    Editor->SetText(FText::GetEmpty());
    Picture.Reset();
    Attachment.Empty();
    Recording.Empty();
    CaptureAudio.Empty();
    MediaKind = 0;
    DrawingRoot.Empty();
    DrawingQuestion.Empty();
    EditableInk = {};
    Draft->HasPicture = false;
    bFailed = false;
    EraseInk();
}

// Keep the last saved version until its replacement or removal commits.
bool SWinkDock::UpdateDrawing(FSavedDrawing* Replacement)
{
    if (!Replacement && !ResumedDrawing.IsValid()) return true;
    const int32 Index = Drawings.IndexOfByPredicate([this](const FSavedDrawing& Item){ return Item.Id==ResumedDrawing; });
    FSavedDrawing Previous;
    if (Index!=INDEX_NONE)
    {
        Previous = MoveTemp(Drawings[Index]);
        Drawings.RemoveAt(Index);
    }
    if (Replacement) Drawings.Insert(MoveTemp(*Replacement),0);
    if (SaveDrawings(Drawings))
    {
        bInboxDirty = true;
        return true;
    }
    if (Replacement) Drawings.RemoveAt(0);
    if (Index!=INDEX_NONE) Drawings.Insert(MoveTemp(Previous),Index);
    Notice = bQueuedDrawing ? TEXT("Queued. Close to retry removing the saved draft.") : TEXT("Could not update drafts.");
    return false;
}

bool SWinkDock::ParkDrawing()
{
    if (!Picture) return true;
    if (Attachment.IsEmpty() || bVoice || bSubmitting)
    {
        Notice = TEXT("Could not save this draft.");
        return false;
    }
    FSavedDrawing Saved;
    Saved.Id = ResumedDrawing.IsValid() ? ResumedDrawing : FGuid::NewGuid();
    Saved.Text = Editor->GetText().ToString();
    Saved.Image.Append(Attachment.GetData(),int32(Attachment.Num()));
    Saved.Audio = CaptureAudio;
    Saved.Root = DrawingRoot;
    Saved.Question = DrawingQuestion;
    if (!UpdateDrawing(&Saved)) return false;
    LastDrawingRoot = DrawingRoot;
    Notice.Empty();
    ClearCard();
    bInboxDirty = true;
    return true;
}

FReply SWinkDock::ResumeDrawing(FGuid Id)
{
    if (!bAccount || !ThreadId.IsEmpty() || bSubmitting || bVoice || bVideo || !SendingThread.IsEmpty() ||
        Draft->Points || Picture || MediaKind || !Editor->GetText().IsEmpty())
    {
        ActionNotice = TEXT("Finish or discard the other draft first.");
        bInboxDirty = true;
        return FReply::Handled();
    }
    const int32 Index = Drawings.IndexOfByPredicate([Id](const FSavedDrawing& Item){ return Item.Id==Id; });
    if (Index==INDEX_NONE) return FReply::Handled();
    const auto& Saved = Drawings[Index];
    auto Png = FModuleManager::LoadModuleChecked<IImageWrapperModule>("ImageWrapper").CreateImageWrapper(EImageFormat::PNG);
    TArray64<uint8> Pixels;
    CaptureBrush Image;
    if (Png && Png->SetCompressed(Saved.Image.GetData(),Saved.Image.Num()) &&
        WinkDraft::Fits(Png->GetWidth(),Png->GetHeight()) && Png->GetRaw(ERGBFormat::BGRA,8,Pixels))
    {
        TArray<uint8> Bytes;
        Bytes.Append(Pixels.GetData(),int32(Pixels.Num()));
        Image = ScreenshotBrush(Png->GetWidth(),Png->GetHeight(),Bytes);
    }
    if (!Image)
    {
        ActionNotice = TEXT("Could not open this capture.");
        bInboxDirty = true;
        return FReply::Handled();
    }
    ResumedDrawing = Id;
    Picture = MoveTemp(Image);
    Draft->HasPicture = true;
    Attachment.Append(Saved.Image.GetData(),Saved.Image.Num());
    CaptureAudio = Saved.Audio;
    DrawingRoot = Saved.Root;
    DrawingQuestion = Saved.Question;
    LastDrawingRoot.Empty();
    Editor->SetText(FText::FromString(Saved.Text));
    bAccount = false;
    bInboxDirty = true;
    Notice.Empty();
    return Write();
}

FReply SWinkDock::ChatDrawing()
{
    LastDrawingRoot.Empty();
    if (!Draft->Points)
    {
        if (CaptureRoot.IsEmpty()) return Write();
        RestoreReplyAfterAttachment(true);
    }
    else
    {
        Draft->Area = {};
        RequestCapture();
    }
    return FReply::Handled();
}

FReply SWinkDock::CloseCard()
{
    if (bSubmitting) return FReply::Handled();
    if (ResumedDrawing.IsValid()) return Discard();
    if (!EditableInk.Points) return Fold();
    AbortVoice(false);
    CaptureRoot = DrawingRoot;
    Notice.Empty();
    auto InkToRestore = MoveTemp(EditableInk);
    ClearCard();
    *Draft = MoveTemp(InkToRestore);
    Change(Mode::Drawing);
    FSlateApplication::Get().SetUserFocusToGameViewport(0);
    return FReply::Handled();
}
#endif

#if WINK_DEVELOPMENT && PLATFORM_MAC && WITH_DEV_AUTOMATION_TESTS
#include "Misc/AutomationTest.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FWinkDrawingTest, "Wink.Slate.DrawingChat",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::ClientContext | EAutomationTestFlags::EngineFilter)

bool FWinkDrawingTest::RunTest(const FString&)
{
    using Mode = WinkDraft::Mode;
    static TArray<uint8> Stored;
    static int32 Sent;
    static bool DenyWrite;
    static FString Receipt;
    Stored.Empty();
    Sent = 0;
    DenyWrite = false;
    Receipt.Empty();
    const auto Dock = SNew(SWinkDock).StartSession(false);
    auto& Client = Dock->Session;
    Client.Close = []{};
    Client.Available = Dock->bPaired = Dock->bArchiveReady = true;
    Client.DraftsRead = [](uint8* Bytes, int32 Capacity){
        if (Bytes && Capacity>=Stored.Num()) FMemory::Memcpy(Bytes,Stored.GetData(),Stored.Num());
        return Stored.Num();
    };
    Client.DraftsWrite = [](const uint8* Bytes, int32 Count){
        if (DenyWrite) return 0;
        Stored.Reset();
        if (Count) Stored.Append(Bytes,Count);
        return 1;
    };
    Client.ReplyMedia = [](const char*, const char*, const char*, const uint8*, int32, int32){ ++Sent; return 1; };
    Client.Send = [](const char*, const uint8*, int32){ ++Sent; return 1; };
    Client.ReplyCaptureVoice = [](const char* Root, const char* Words, const char* Question, const uint8*, int32 Count,
        int32 Kind, const uint8* Audio, int32 Length){
        if (FCStringAnsi::Strcmp(Root,"thread") || FCStringAnsi::Strcmp(Words,"reply") ||
            FCStringAnsi::Strcmp(Question,"question") || Count<=0 || Kind || Length!=1 || Audio[0]!=42) return 0;
        ++Sent;
        return 1;
    };
    Client.Poll = [](char* Bytes, int32 Capacity){
        if (Receipt.IsEmpty()) return 0;
        FTCHARToUTF8 Json(*Receipt);
        const int32 Size = Json.Length()+1;
        if (Size>Capacity) return -Size;
        FMemory::Memcpy(Bytes,Json.Get(),Size);
        Receipt.Empty();
        return Size;
    };
    const auto Capture = [&]{
        Dock->Draft->Add(.5f,.5f,true);
        Dock->ChatDrawing();
        TestTrue(TEXT("Chat requests a snapshot"),Dock->Is(Mode::Capturing));
        TArray<FColor> Pixels;
        Pixels.Init(FColor::Black,32*32);
        Dock->FinishCapture(Pixels,FIntVector(32,32,0));
        TestTrue(TEXT("Ink is baked into the reviewed image"),Pixels[16*32+16]==FColor(255,61,139) &&
            Dock->Is(Mode::Writing) && Dock->Picture && !Dock->Attachment.IsEmpty());
    };
    Dock->Change(Mode::Drawing);
    Dock->ChatDrawing();
    TestTrue(TEXT("Empty canvas opens ordinary Chat"),Dock->Is(Mode::Writing) && !Dock->Picture);
    Dock->Change(Mode::Drawing);
    Capture();
    Dock->Editor->SetText(FText::FromString(TEXT("discard")));
    Dock->CloseCard();
    TestTrue(TEXT("X restores pencil and ink only"),Dock->Is(Mode::Drawing) && Dock->Draft->Points==1 &&
        !Dock->Picture && Dock->Editor->GetText().IsEmpty() && Stored.IsEmpty());
    Capture();
    Dock->Editor->SetText(FText::FromString(TEXT("first")));
    DenyWrite = true;
    Dock->Fold();
    TestTrue(TEXT("Failed write keeps the open card"),Dock->Picture && Dock->Drawings.IsEmpty());
    DenyWrite = false;
    Dock->Fold();
    TestTrue(TEXT("Outside saves and clears"),Dock->Is(Mode::Folded) && !Dock->Draft->Points &&
        !Dock->Picture && !Stored.IsEmpty() && Dock->Editor->GetText().IsEmpty());
    Dock->ThreadId = TEXT("thread");
    Dock->ReplyQuestion = TEXT("question");
    auto& Row = Dock->Conversations.AddDefaulted_GetRef();
    Row.Id = Dock->ThreadId;
    Row.DraftText = TEXT("reply");
    Row.DraftVoice.Add(42);
    Dock->bAccount = true;
    Dock->Change(Mode::Writing);
    Dock->StartAttachment(3,Dock->ThreadId);
    TestTrue(TEXT("Draw accepts an existing voice note"),Dock->Is(Mode::Drawing));
    Capture();
    Dock->Fold();
    Dock->Drawings.Empty();
    if (!TestTrue(TEXT("Independent saved cards survive reload"),Dock->LoadDrawings() && Dock->Drawings.Num()==2)) return false;
    Dock->bAccount = true;
    Dock->ThreadId.Empty();
    const auto Original = Stored;
    const FGuid ReplyId = Dock->Drawings[0].Id;
    Dock->ResumeDrawing(ReplyId);
    TestTrue(TEXT("Review never sends or deletes"),!Sent && Stored==Original && Dock->ResumedDrawing==ReplyId);
    Dock->Editor->SetText(FText::FromString(TEXT("edited")));
    DenyWrite = true;
    Dock->Fold();
    TestTrue(TEXT("Failed update preserves both versions"),Dock->Picture && Stored==Original &&
        Dock->Drawings[0].Text==TEXT("reply") && Dock->Editor->GetText().ToString()==TEXT("edited"));
    DenyWrite = false;
    Dock->Fold();
    if (!TestTrue(TEXT("Same draft updated once"),Dock->LoadDrawings() && Dock->Drawings.Num()==2 &&
        Dock->Drawings[0].Id==ReplyId && Dock->Drawings[0].Text==TEXT("edited"))) return false;
    Dock->bAccount = true;
    Dock->ResumeDrawing(ReplyId);
    Dock->Editor->SetText(FText::FromString(TEXT("reply")));
    const auto BeforeSend = Stored;
    Dock->Submit();
    TestTrue(TEXT("Explicit Send includes thread, question and voice"),Sent==1 && Dock->bSubmitting && BeforeSend==Stored);
    Receipt = TEXT("{\"type\":\"queued\",\"state\":\"reply\",\"id\":\"sent\"}");
    Dock->Drain();
    TestTrue(TEXT("Receipt clears only the submitted card"),!Dock->bSubmitting && !Dock->Picture &&
        !Dock->Draft->Points && Dock->CaptureAudio.IsEmpty() && Dock->DrawingRoot.IsEmpty() && Dock->Drawings.Num()==1);
    Dock->bAccount = true;
    Dock->ResumeDrawing(Dock->Drawings[0].Id);
    TestTrue(TEXT("First draft is a separate instruction"),Dock->DrawingRoot.IsEmpty() &&
        Dock->Editor->GetText().ToString()==TEXT("first") && Dock->CaptureAudio.IsEmpty() && Sent==1);
    Dock->Submit();
    Receipt = TEXT("{\"type\":\"queued\",\"id\":\"another\"}");
    DenyWrite = true;
    Dock->Drain();
    Dock->Submit();
    TestTrue(TEXT("Failed removal after queue prevents duplicate send"),Sent==2 && Dock->bQueuedDrawing && !Stored.IsEmpty());
    DenyWrite = false;
    Dock->CloseCard();
    TestTrue(TEXT("Send starts fresh"),Sent==2 && !Dock->Picture && Dock->Editor->GetText().IsEmpty() && Stored.IsEmpty());
    for (bool Close : {false,true})
    {
        Dock->Change(Mode::Drawing);
        Capture();
        Dock->Fold();
        if (!TestTrue(TEXT("Saved before dismissal"),Dock->Drawings.Num()==1)) return false;
        Dock->bAccount = true;
        Dock->ResumeDrawing(Dock->Drawings[0].Id);
        DenyWrite = true;
        Dock->CloseCard();
        TestTrue(TEXT("Failed removal keeps card"),Dock->Picture && !Stored.IsEmpty());
        DenyWrite = false;
        if (Close) Dock->CloseCard(); else Dock->Discard();
        TestTrue(TEXT("X and Discard remove a resumed draft"),Stored.IsEmpty() && !Dock->Picture && Dock->Drawings.IsEmpty());
    }
    Dock->Change(Mode::Drawing);
    Dock->Draft->Add(.3f,.6f,true);
    Dock->ToggleDraw();
    Dock->ChatDrawing();
    TArray<FColor> Empty;
    Dock->FinishCapture(Empty,FIntVector(0,0,0));
    TestTrue(TEXT("Failed Chat keeps the pencil after leaving draw mode"),Dock->Is(Mode::Drawing) && Dock->Draft->Points==1);
    Dock->ResetChannel();
    TestTrue(TEXT("Reset detaches drafts"),Dock->Drawings.IsEmpty());
    Stored.Empty();
    return !HasAnyErrors();
}
#endif
