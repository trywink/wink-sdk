#include "SWinkDock.h"

#if WINK_DEVELOPMENT
bool SWinkDock::CanVoice() const
{
    return !bVoiceSaving && (bVoice || (Is(Mode::Writing) && bPaired && !bAccount && !bSubmitting && !bQueuedDrawing &&
        !bViewing && !PreviewImage && CaptureAudio.IsEmpty() &&
        ((!Picture && !MediaKind) || (CaptureRoot.IsEmpty() && (DrawingRoot.IsEmpty() ? Session.CaptureVoice!=nullptr : Session.ReplyCaptureVoice!=nullptr) && (Picture || MediaKind==2))) &&
        Session.Available && Session.Media && Session.VoiceBegin && Session.VoiceNextLevel &&
        Session.VoiceFinish && Session.VoicePoll && Session.VoiceCancel && Session.VoiceAvailable && Session.VoiceAvailable()));
}

FReply SWinkDock::ToggleVoice()
{
    if (!CanVoice()) return FReply::Handled();
    if (!bVoice)
    {
        bVoice = Session.VoiceBegin() == 1;
        VoiceStarted = FPlatformTime::Seconds();
        VoiceLevel = 0;
        Meter->Reset(!CaptureRoot.IsEmpty());
        Notice = bVoice ? TEXT("") : TEXT("Could not start the voice note.");
    }
    else if (Session.VoiceFinish() == 1)
    {
        bVoiceSaving = true;
        SavingStarted = FPlatformTime::Seconds();
        VoiceBytes.SetNumUninitialized(1000000);
    }
    else AbortVoice(true);
    return FReply::Handled();
}

void SWinkDock::AbortVoice(bool Failed)
{
    if (!bVoice) return;
    Session.VoiceCancel();
    bVoice = bVoiceSaving = false;
    Meter->Reset(false);
    VoiceLevel = 0;
    VoiceBytes.Empty();
    EndAttachment(false);
    if (Failed) Notice = TEXT("Could not save the voice note.");
}

void SWinkDock::TickVoice()
{
    if (!bVoice) return;
    if (!bPaired || !Is(Mode::Writing) || bAccount) return AbortVoice(false);
    const double Seconds = FPlatformTime::Seconds()-VoiceStarted;
    if (!bVoiceSaving)
    {
        const int32 Status = WinkDraft::DrainLevels(Session.VoiceNextLevel, [this](int32 Level){
            VoiceLevel = Level;
            Meter->Sample(Level);
        });
        if (Status == -2 || Seconds>=60) ToggleVoice();
        else if (Status < 0) AbortVoice(true);
        return;
    }
    const int32 Count = Session.VoicePoll(VoiceBytes.GetData(), VoiceBytes.Num());
    if (!Count && FPlatformTime::Seconds()-SavingStarted<15) return;
    if (Count<=0 || Count>VoiceBytes.Num()) return AbortVoice(true);
    VoiceBytes.SetNum(Count);
    bVoice = bVoiceSaving = false;
    Meter->Reset(false);
    VoiceLevel = 0;
    if (Picture || MediaKind==2)
    {
        if (CaptureRoot.IsEmpty() && (DrawingRoot.IsEmpty() ? Session.CaptureVoice!=nullptr : Session.ReplyCaptureVoice!=nullptr)) CaptureAudio = MoveTemp(VoiceBytes);
        else VoiceBytes.Empty();
        return;
    }
    if (!AttachEncoded(MoveTemp(VoiceBytes),1))
    {
        VoiceBytes.Empty();
        Notice = TEXT("Could not attach the voice note.");
    }
    EndAttachment(MediaKind == 1);
}
#endif
