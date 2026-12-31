#include "SWinkDock.h"

#if WINK_DEVELOPMENT
#include "ImageUtils.h"
#include "Engine/Texture2D.h"

#if PLATFORM_MAC && WITH_DEV_AUTOMATION_TESTS
#include "Fonts/FontCache.h"
#include "Misc/AutomationTest.h"
#include "Rendering/SlateRenderer.h"

IMPLEMENT_SIMPLE_AUTOMATION_TEST(FWinkMacFontTest, "Wink.Slate.MacGlyphs",
    EAutomationTestFlags::EditorContext | EAutomationTestFlags::ClientContext | EAutomationTestFlags::EngineFilter)

bool FWinkMacFontTest::RunTest(const FString&)
{
    const auto Cache = FSlateApplication::Get().GetRenderer()->GetFontCache();
    const auto Info = SWinkDock::Font(TEXT("Inter-Regular.ttf"), 16);
    const auto Smaller = SWinkDock::Font(TEXT("Inter-Regular.ttf"), 12);
    TestTrue(TEXT("Slate retains one composite font across sizes"), Info.GetCompositeFont() == Smaller.GetCompositeFont());
    float Scale = 1.f;
    const auto& Latin = Cache->GetFontDataForCodepoint(Info, 'A', Scale);
    TestTrue(TEXT("Latin text keeps the bundled face"), Latin.GetFontFilename().EndsWith(TEXT("Inter-Regular.ttf")));
    // Do not count the editor's last-resort symbols as glyph support in a packaged game.
    for (const int32 Code : {0x0627, 0x064E, 0x06CC, 0x05E9, 0x0928, 0x1161, 0xD55C, 0x4E2D, 0x2764})
    {
        const auto& Data = Cache->GetFontDataForCodepoint(Info, Code, Scale);
        TestTrue(FString::Printf(TEXT("Local glyph U+%04X"), Code), Cache->CanLoadCodepoint(Data, Code, EFontFallback::FF_NoFallback));
    }
    return !HasAnyErrors();
}
#endif

SWinkDock::CaptureBrush SWinkDock::ScreenshotBrush(int32 Width, int32 Height, const TArray<uint8>& Bytes)
{
    if (!WinkDraft::Fits(Width,Height) || Bytes.Num()!=Width*Height*4) return nullptr;
    auto* Texture = UTexture2D::CreateTransient(Width,Height,PF_B8G8R8A8,NAME_None,
        TConstArrayView64<uint8>(Bytes.GetData(),Bytes.Num()));
    if (!Texture) return nullptr;
    Texture->SRGB = false;
    Texture->NeverStream = true;
    Texture->UpdateResource();
    return FDeferredCleanupSlateBrush::CreateBrush(Texture);
}

void SWinkDock::FinishCapture(TArray<FColor>& Pixels, FIntVector Size)
{
    if (!Is(Mode::Capturing)) return;
    const auto Crop = Draft->Area.Pixels(Size.X,Size.Y,false);
    Draft->Area = {};
    if (WinkDraft::Fits(Size.X, Size.Y) && WinkDraft::Fits(Crop.W,Crop.H) && Pixels.Num() == Size.X * Size.Y)
    {
        for (auto& Pixel : Pixels) Pixel.A = 255;
        const float Scale = Size.X / FMath::Max(1.f, float(GetCachedGeometry().GetLocalSize().X));
        WinkDraft::Paint(*Draft, Size.X, Size.Y, Scale, [&Pixels](int I) { Pixels[I] = FColor(255, 61, 139); });
        if (Crop.W!=Size.X || Crop.H!=Size.Y)
        {
            for (int32 Row=0; Row<Crop.H; ++Row)
                FMemory::Memmove(Pixels.GetData()+Row*Crop.W, Pixels.GetData()+(Crop.Y+Row)*Size.X+Crop.X, Crop.W*sizeof(FColor));
            Pixels.SetNum(Crop.W*Crop.H);
            Size = FIntVector(Crop.W,Crop.H,0);
        }
        if (Session.Available)
        {
            Attachment.Reset();
            FImageUtils::PNGCompressImageArray(Size.X, Size.Y, Pixels, Attachment);
            if (Attachment.Num() > 5000000) Attachment.Empty();
        }
        TArray<uint8> Bytes;
        Bytes.Append(reinterpret_cast<const uint8*>(Pixels.GetData()), Pixels.Num() * sizeof(FColor));
        Picture = ScreenshotBrush(Size.X,Size.Y,Bytes);
    }
    if (Draft->Points)
    {
        if (Attachment.IsEmpty() && Session.Available) Picture.Reset();
        if (Picture)
        {
            EditableInk = *Draft;
            EditableInk.AcceptingStroke = false;
            if (!CaptureRoot.IsEmpty())
            {
                DrawingRoot = CaptureRoot;
                DrawingQuestion = ReplyQuestion;
                CaptureRoot.Empty();
                for (auto& Row : Conversations)
                {
                    if (Row.Id!=DrawingRoot) continue;
                    Editor->SetText(FText::FromString(Row.DraftText));
                    Row.DraftText.Empty();
                    CaptureAudio = MoveTemp(Row.DraftVoice);
                    break;
                }
            }
        }
        else Attachment.Empty();
    }
    Draft->Captured(Picture.IsValid());
    bFailed = !Picture;
    Ink->Invalidate(EInvalidateWidgetReason::Paint);
    SetVisibility(EVisibility::SelfHitTestInvisible);
    if (!Picture && Draft->Points) return Change(Mode::Drawing);
    if (!CaptureRoot.IsEmpty()) return EndAttachment(Picture.IsValid());
    if (Is(WinkDraft::Mode::Writing)) Write();
    else Change(WinkDraft::Mode::Bar);
}

#endif
