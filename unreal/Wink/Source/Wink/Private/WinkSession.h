#pragma once
#include "WinkBuild.h"

#if WINK_DEVELOPMENT
#include "WinkClient.h"
#include "WinkVideo.h"
#include "WinkVoice.h"
#include "Interfaces/IPluginManager.h"
#include "Misc/ConfigCacheIni.h"
#include "Misc/SecureHash.h"
#include "Serialization/JsonSerializer.h"
#if PLATFORM_MAC
#include <dlfcn.h>
#endif

// The bridge owns networking and storage. Poll only drains its local event queue.
class FWinkSession final
{
public:
    FString LocalFolder;
    FWinkSession() = default;
    FWinkSession(const FWinkSession&) = delete;
    FWinkSession& operator=(const FWinkSession&) = delete;
    ~FWinkSession() { if (Available) Close(); }

    void Start()
    {
#if PLATFORM_MAC
        if (!GConfig) return;
        FString Origin = TEXT("https://cloud.trywink.dev");
        FString Port;
        if (GConfig->GetString(TEXT("Wink"), TEXT("LoopbackPort"), Port, GGameIni))
        {
            // The test library rejects HTTPS. Never fall back to the normal origin for a malformed port.
            if (Port.IsEmpty() || Port.Len() > 5 || Port[0] == '0') return;
            for (const TCHAR C : Port) if (C < '0' || C > '9') return;
            if (FCString::Atoi(*Port) > 65535) return;
            Origin = TEXT("http://127.0.0.1:") + Port;
        }
        if (__builtin_available(macOS 26, *))
        {
            const auto Plugin = IPluginManager::Get().FindPlugin(TEXT("Wink"));
            if (!Plugin) return;
            const auto Path = FPaths::ConvertRelativePathToFull(FPaths::Combine(Plugin->GetBaseDir(),
                TEXT("Binaries/Mac/libWinkClient.dylib")));
            // Swift tasks can outlive close. Keep the image loaded for the process lifetime.
            static void* Library = dlopen(TCHAR_TO_UTF8(*Path), RTLD_LOCAL | RTLD_NOW);
            if (!Library) return;
            Echo = reinterpret_cast<decltype(Echo)>(dlsym(Library, "wink_client_echo"));
            Glyph = reinterpret_cast<decltype(Glyph)>(dlsym(Library, "wink_client_glyph"));
            Open = reinterpret_cast<decltype(Open)>(dlsym(Library, "wink_client_open"));
            Alias = reinterpret_cast<decltype(Alias)>(dlsym(Library, "wink_client_alias"));
            VideoAvailable = reinterpret_cast<decltype(VideoAvailable)>(dlsym(Library, "wink_video_available"));
            VideoWithVoice = reinterpret_cast<decltype(VideoWithVoice)>(dlsym(Library, "wink_video_begin_with_voice"));
            VideoBegin = reinterpret_cast<decltype(VideoBegin)>(dlsym(Library, "wink_video_begin"));
            VideoFrame = reinterpret_cast<decltype(VideoFrame)>(dlsym(Library, "wink_video_frame"));
            VideoFinish = reinterpret_cast<decltype(VideoFinish)>(dlsym(Library, "wink_video_finish"));
            VideoPoll = reinterpret_cast<decltype(VideoPoll)>(dlsym(Library, "wink_video_poll"));
            VideoCancel = reinterpret_cast<decltype(VideoCancel)>(dlsym(Library, "wink_video_cancel"));
            VoiceAvailable = reinterpret_cast<decltype(VoiceAvailable)>(dlsym(Library, "wink_voice_available"));
            VoiceBegin = reinterpret_cast<decltype(VoiceBegin)>(dlsym(Library, "wink_voice_begin"));
            VoiceLevel = reinterpret_cast<decltype(VoiceLevel)>(dlsym(Library, "wink_voice_level"));
            VoiceNextLevel = reinterpret_cast<decltype(VoiceNextLevel)>(dlsym(Library, "wink_voice_next_level"));
            VoiceFinish = reinterpret_cast<decltype(VoiceFinish)>(dlsym(Library, "wink_voice_finish"));
            VoicePoll = reinterpret_cast<decltype(VoicePoll)>(dlsym(Library, "wink_voice_poll"));
            VoiceCancel = reinterpret_cast<decltype(VoiceCancel)>(dlsym(Library, "wink_voice_cancel"));
            Preview = reinterpret_cast<decltype(Preview)>(dlsym(Library, "wink_client_preview"));
            Thumbnail = reinterpret_cast<decltype(Thumbnail)>(dlsym(Library, "wink_client_thumbnail"));
            ThumbnailRead = reinterpret_cast<decltype(ThumbnailRead)>(dlsym(Library, "wink_client_thumbnail_read"));
            Active = reinterpret_cast<decltype(Active)>(dlsym(Library, "wink_client_active"));
            ReplyCaptureVoice = reinterpret_cast<decltype(ReplyCaptureVoice)>(dlsym(Library, "wink_client_reply_capture_voice"));
            CaptureVoice = reinterpret_cast<decltype(CaptureVoice)>(dlsym(Library, "wink_client_capture_voice"));
            Screen = reinterpret_cast<decltype(Screen)>(dlsym(Library, "wink_client_screen"));
            PreviewClose = reinterpret_cast<decltype(PreviewClose)>(dlsym(Library, "wink_client_preview_close"));
            Image = reinterpret_cast<decltype(Image)>(dlsym(Library, "wink_client_image"));
            DraftsRead = reinterpret_cast<decltype(DraftsRead)>(dlsym(Library, "wink_client_drafts_read"));
            DraftsWrite = reinterpret_cast<decltype(DraftsWrite)>(dlsym(Library, "wink_client_drafts_write"));
            ReplyMedia = reinterpret_cast<decltype(ReplyMedia)>(dlsym(Library, "wink_client_reply_media"));
            Media = reinterpret_cast<decltype(Media)>(dlsym(Library, "wink_client_media"));
            Action = reinterpret_cast<decltype(Action)>(dlsym(Library, "wink_client_action"));
            Pair = reinterpret_cast<decltype(Pair)>(dlsym(Library, "wink_client_pair"));
            Confirm = reinterpret_cast<decltype(Confirm)>(dlsym(Library, "wink_client_confirm"));
            Send = reinterpret_cast<decltype(Send)>(dlsym(Library, "wink_client_send"));
            Refresh = reinterpret_cast<decltype(Refresh)>(dlsym(Library, "wink_client_refresh"));
            Poll = reinterpret_cast<decltype(Poll)>(dlsym(Library, "wink_client_poll"));
            Close = reinterpret_cast<decltype(Close)>(dlsym(Library, "wink_client_close"));
            if (!Open || !Pair || !Confirm || !Send || !Refresh || !Poll || !Close) return;
            const FString Project = FPaths::ConvertRelativePathToFull(FPaths::ProjectDir());
            const FString Directory = FPaths::Combine(FPaths::ConvertRelativePathToFull(FPlatformProcess::UserSettingsDir()), TEXT("Wink"),
                FMD5::HashAnsiString(*(Project + TEXT("|") + Origin)));
            LocalFolder = Directory;
            Available = Open(TCHAR_TO_UTF8(*Directory), TCHAR_TO_UTF8(*Origin)) == 1;
        }
#endif
    }

    bool Next(FString& Type, FString& State, FString& Id, FString& Text, TSharedPtr<FJsonObject>& Event)
    {
        if (!Available) return false;
        if (!Buffer.Num()) Buffer.SetNumUninitialized(1024);
        int32 Size = Poll(Buffer.GetData(), Buffer.Num());
        if (Size < 0 && Size >= -1024 * 1024)
        {
            Buffer.SetNumUninitialized(-Size);
            Size = Poll(Buffer.GetData(), Buffer.Num());
        }
        if (Size <= 0 || Size > Buffer.Num() || Buffer[Size-1]) return false;
        const FString Json(UTF8_TO_TCHAR(Buffer.GetData()));
        if (!FJsonSerializer::Deserialize(TJsonReaderFactory<>::Create(Json), Event) || !Event ||
            !Event->TryGetStringField(TEXT("type"), Type)) return false;
        Event->TryGetStringField(TEXT("state"), State);
        Event->TryGetStringField(TEXT("id"), Id);
        Event->TryGetStringField(TEXT("text"), Text);
        return true;
    }

    bool Available = false;
    decltype(&wink_client_echo) Echo = nullptr;
    decltype(&wink_client_alias) Alias = nullptr;
    decltype(&wink_video_available) VideoAvailable = nullptr;
    decltype(&wink_video_begin) VideoBegin = nullptr;
    decltype(&wink_video_begin_with_voice) VideoWithVoice = nullptr;
    decltype(&wink_video_frame) VideoFrame = nullptr;
    decltype(&wink_video_finish) VideoFinish = nullptr;
    decltype(&wink_video_poll) VideoPoll = nullptr;
    decltype(&wink_video_cancel) VideoCancel = nullptr;
    decltype(&wink_voice_available) VoiceAvailable = nullptr;
    decltype(&wink_voice_begin) VoiceBegin = nullptr;
    decltype(&wink_voice_level) VoiceLevel = nullptr;
    decltype(&wink_voice_next_level) VoiceNextLevel = nullptr;
    decltype(&wink_voice_finish) VoiceFinish = nullptr;
    decltype(&wink_voice_poll) VoicePoll = nullptr;
    decltype(&wink_voice_cancel) VoiceCancel = nullptr;
    decltype(&wink_client_preview) Preview = nullptr;
    decltype(&wink_client_thumbnail) Thumbnail = nullptr;
    decltype(&wink_client_thumbnail_read) ThumbnailRead = nullptr;
    decltype(&wink_client_active) Active = nullptr;
    decltype(&wink_client_reply_capture_voice) ReplyCaptureVoice = nullptr;
    decltype(&wink_client_capture_voice) CaptureVoice = nullptr;
    decltype(&wink_client_screen) Screen = nullptr;
    decltype(&wink_client_preview_close) PreviewClose = nullptr;
    decltype(&wink_client_image) Image = nullptr;
    decltype(&wink_client_drafts_read) DraftsRead = nullptr;
    decltype(&wink_client_drafts_write) DraftsWrite = nullptr;
    decltype(&wink_client_reply_media) ReplyMedia = nullptr;
    decltype(&wink_client_media) Media = nullptr;
    decltype(&wink_client_action) Action = nullptr;
    decltype(&wink_client_pair) Pair = nullptr;
    decltype(&wink_client_confirm) Confirm = nullptr;
    decltype(&wink_client_send) Send = nullptr;
    decltype(&wink_client_refresh) Refresh = nullptr;

private:
#if PLATFORM_MAC && WITH_DEV_AUTOMATION_TESTS
    friend class FWinkDrawingTest;
#endif
    decltype(&wink_client_glyph) Glyph = nullptr;
    decltype(&wink_client_open) Open = nullptr;
    decltype(&wink_client_close) Close = nullptr;
    decltype(&wink_client_poll) Poll = nullptr;
    TArray<char> Buffer;
};
#endif
