#include "WinkBuild.h"

#if WINK_DEVELOPMENT
#include "SWinkDock.h"
#include "IWinkModule.h"
#include "Containers/Ticker.h"
#include "Engine/Engine.h"
#include "Engine/GameViewportClient.h"
#include "Engine/World.h"
#include "Framework/Application/SlateApplication.h"
#include "HAL/IConsoleManager.h"
#include "Misc/App.h"
#include "Modules/ModuleManager.h"
#include "Layout/WidgetPath.h"
#include "Rendering/SlateRenderer.h"
#include "RenderingThread.h"
#include "RHICommandList.h"
#if __has_include("Slate/SlateViewportProvider.h")
#include "Slate/SlateViewportProvider.h"
#endif
#include "Widgets/SViewport.h"
#include "Widgets/Layout/SDPIScaler.h"
#include "Widgets/SWindow.h"
#include <atomic>

namespace
{
    UGameViewportClient* GameViewport()
    {
        if (!GEngine) return nullptr;
        UGameViewportClient* View = nullptr;
        for (const FWorldContext& Context : GEngine->GetWorldContexts())
        {
            if (Context.WorldType != EWorldType::PIE && Context.WorldType != EWorldType::Game) continue;
            UGameViewportClient* Client = Context.GameViewport;
            if (!IsValid(Client) || !IsValid(Client->GetWorld()) || !Client->GetGameViewportWidget().IsValid()) continue;
            // A console command must never capture another player's window in a multi-client PIE session.
            if (View && View != Client) return nullptr;
            View = Client;
        }
        return View;
    }
}

class FWinkModule final : public IWinkModule
{
public:
    bool SetContext(const TMap<FString,FString>& Defaults, const TMap<FString,FString>& Screen) override
    {
        return IsInGameThread() && Dock && Current.IsValid() && GameViewport()==Current.Get()
            && Viewport.Pin()==Current->GetGameViewportWidget() && Dock->SetContext(Defaults,Screen);
    }

    void StartupModule() override
    {
        if (IsRunningCommandlet() || IsRunningDedicatedServer() || !FApp::CanEverRender() || !FSlateApplication::IsInitialized()) return;
        Command = IConsoleManager::Get().RegisterConsoleCommand(
            TEXT("Wink.Capture"), TEXT("Attach the current viewport to a local Wink draft."),
            FConsoleCommandDelegate::CreateRaw(this, &FWinkModule::Capture), ECVF_Default);
        Ticker = FTSTicker::GetCoreTicker().AddTicker(FTickerDelegate::CreateRaw(this, &FWinkModule::Tick), 0.1f);
    }

    void ShutdownModule() override
    {
        const bool bRendering = Ticker.IsValid() || Readback.IsValid() || VideoHook.IsValid();
        if (Ticker.IsValid()) FTSTicker::RemoveTicker(Ticker);
        if (Command) IConsoleManager::Get().UnregisterConsoleObject(Command);
        Detach();
        // Wait for any in-flight callback before the module code can be unloaded.
        if (bRendering && IsInGameThread()) FlushRenderingCommands();
    }

private:
    // Keep only a plain result across threads. Never follow a widget or UObject on the render thread.
    struct FCapture
    {
        std::atomic<bool> Started{false}, Done{false};
        TArray<FColor> Pixels;
        FIntRect Rect;
        FIntPoint Extent;
        double Start = FPlatformTime::Seconds();
    };

    bool CaptureBounds(FIntRect& Rect, FIntPoint& Extent) const
    {
        auto& App = FSlateApplication::Get();
        const auto Window = Owner.Pin();
        const auto Widget = Viewport.Pin();
        FWidgetPath Path;
        if (bInterrupted || !World.IsValid() || World->bIsTearingDown || !App.IsActive() || !Window || !Window->IsActive() || Window->IsWindowMinimized() ||
            !Widget || App.FindWidgetWindow(Widget.ToSharedRef()) != Window ||
            !App.GeneratePathToWidgetUnchecked(Widget.ToSharedRef(), Path)) return false;
        const auto Arranged = Path.FindArrangedWidget(Widget.ToSharedRef());
        if (!Arranged.IsSet()) return false;
        const FGeometry& Geometry = Arranged.GetValue().Geometry;
        // Layout dimensions cannot bound a rendered, scaled or rotated parent.
        if (Geometry.HasRenderTransform()) return false;
        const FVector2D Origin = FVector2D(Geometry.GetAbsolutePosition()) - FVector2D(Window->GetPositionInScreen());
        const FVector2D End = Origin + FVector2D(Geometry.GetDrawSize());
        const FVector2D Size = Window->GetSizeInScreen();
        // Round inward, including in an embedded PIE tab. Never sample outside this viewport.
        Rect = FIntRect(FMath::CeilToInt(Origin.X), FMath::CeilToInt(Origin.Y),
            FMath::FloorToInt(End.X), FMath::FloorToInt(End.Y));
        Extent = FIntPoint(FMath::RoundToInt(Size.X), FMath::RoundToInt(Size.Y));
        return Rect.Min.X >= 0 && Rect.Min.Y >= 0 && Rect.Max.X <= Extent.X && Rect.Max.Y <= Extent.Y &&
            WinkDraft::Fits(Rect.Width(), Rect.Height());
    }

    void ClearCapture()
    {
        if (Pending) Pending->Started.store(true);
        if (Readback.IsValid() && FSlateApplication::IsInitialized())
        {
            if (auto* Renderer = FSlateApplication::Get().GetRenderer())
                Renderer->OnBackBufferReadyToPresent().Remove(Readback);
        }
        Readback.Reset();
        Pending.Reset();
        bInterrupted = false;
    }

    void TickCapture()
    {
        FIntRect Rect;
        FIntPoint Extent;
        TArray<FColor> Pixels;
        FIntVector Size(0,0,0);
        auto* Renderer = FSlateApplication::Get().GetRenderer();
        if (Renderer && CaptureBounds(Rect, Extent))
        {
            if (!Pending)
            {
                // A forced Slate redraw can reuse a frame containing the previous draft.
                // Drain pre-hide draws, then read one normal presentation, including game UMG.
                FlushRenderingCommands();
                Pending = MakeShared<FCapture, ESPMode::ThreadSafe>();
                Pending->Rect = Rect;
                Pending->Extent = Extent;
                Readback = Renderer->OnBackBufferReadyToPresent().AddLambda(
                    [Data=Pending, Window=Owner.Pin().Get()](SWindow& Presented, auto& Buffer)
                {
                    if (&Presented != Window || Data->Started.exchange(true)) return;
#if __has_include("Slate/SlateViewportProvider.h")
                    FRHITexture* Target = Buffer.GetBackBufferResource();
#else
                    FRHITexture* Target = Buffer.GetReference();
#endif
                    if (Target && Target->GetDesc().Extent == Data->Extent)
                    {
                        // Metal may resize the array and return without writing any pixels.
                        const int32 Count = Data->Rect.Width() * Data->Rect.Height();
                        Data->Pixels.SetNumZeroed(Count);
                        FRHICommandListExecutor::GetImmediateCommandList().ReadSurfaceData(
                            Target, Data->Rect, Data->Pixels, FReadSurfaceDataFlags());
                        if (Data->Pixels.Num() != Count || !Data->Pixels.ContainsByPredicate(
                            [](const FColor& Pixel) { return Pixel != FColor::Transparent; }))
                            Data->Pixels.Reset();
                    }
                    Data->Done.store(true, std::memory_order_release);
                });
                return;
            }
            if (Pending->Rect == Rect && Pending->Extent == Extent && FPlatformTime::Seconds() - Pending->Start < 2.)
            {
                if (!Pending->Done.load(std::memory_order_acquire)) return;
                Pixels = MoveTemp(Pending->Pixels);
                Size = FIntVector(Rect.Width(), Rect.Height(), 0);
            }
        }
        ClearCapture();
        Dock->FinishCapture(Pixels, Size);
    }

    void Interrupted()
    {
        if (!Dock || !Dock->Is(WinkDraft::Mode::Capturing)) return;
        if (Dock->RecordingGame()) return Dock->AbortVideo(true);
        bInterrupted = true;
        if (Pending) Pending->Started.store(true);
    }

    bool Tick(float)
    {
        if (!FSlateApplication::IsInitialized()) { Detach(); return true; }
        UGameViewportClient* Client = GameViewport();
        const bool bNewView = !Client || Client != Current.Get() ||
            Viewport.Pin() != Client->GetGameViewportWidget() || Owner.Pin() != Client->GetWindow();
        if (Dock && (bNewView || !DockLayer->GetParentWidget().IsValid())) Detach();
        if (!Client || !Client->GetWindow()) return true;
        if (!Dock)
        {
            Current = Client;
            Owner = Client->GetWindow();
            LostWindow = Client->GetWindow()->GetOnWindowDeactivatedEvent().AddRaw(this, &FWinkModule::Interrupted);
            ClosedWindow = Client->GetWindow()->GetOnWindowClosedEvent().AddLambda(
                [this](const TSharedRef<SWindow>&) { Interrupted(); });
            LostFocus = FSlateApplication::Get().OnApplicationActivationStateChanged().AddLambda(
                [this](bool Active) { if (!Active) Interrupted(); });
            Viewport = Client->GetGameViewportWidget();
            Dock = SNew(SWinkDock);
            VideoHook = Client->OnDrawn().AddRaw(this, &FWinkModule::DrawVideo);
            DockLayer = SNew(SDPIScaler).Visibility(EVisibility::SelfHitTestInvisible)[Dock.ToSharedRef()];
            Client->AddViewportWidgetContent(DockLayer.ToSharedRef(), 10000);
        }
        if (World.Get() != Client->GetWorld())
        {
            Interrupted();
            World = Client->GetWorld();
        }
        // The game layer may cancel high-DPI window scaling. Restore a logical
        // point minimum locally, measuring the wrapper before its child scale.
        const float ViewScale = Client->GetGameViewportWidget()->GetCachedGeometry().GetAccumulatedLayoutTransform().GetScale();
        const float LayerScale = DockLayer->GetCachedGeometry().GetAccumulatedLayoutTransform().GetScale();
        const float Desired = ViewScale > 1.f && LayerScale > 0.f ? FMath::Max(1.f, ViewScale / LayerScale) : 1.f;
        if (!FMath::IsNearlyEqual(DockScale, Desired))
        {
            DockScale = Desired;
            DockLayer->SetDPIScale(Desired);
        }
        Dock->UpdateActivity(FSlateApplication::Get().IsActive());
        Dock->Drain();
        Dock->TickVoice();
        Dock->LayoutBar();
        if (Dock->RecordingGame()) { Dock->TickVideo(); return true; }
        if (Dock->Is(WinkDraft::Mode::Capturing)) TickCapture();
        else if (Pending) ClearCapture();
        return true;
    }

    void Capture() { if (Dock) Dock->RequestCapture(); }

    void DrawVideo()
    {
        if (!Dock || !Dock->WantsVideoFrame()) return;
        FIntRect View;
        FIntPoint Extent;
        if (!FSlateApplication::IsInitialized() || !Current.IsValid() || Current.Get() != GameViewport() ||
            Current->GetWorld() != World.Get() || Current->GetWindow() != Owner.Pin() ||
            Current->GetGameViewportWidget() != Viewport.Pin() || !CaptureBounds(View, Extent))
            return Dock->AbortVideo(true);
        Dock->DrawVideo(Owner.Pin().Get(), View, Extent);
    }

    void Detach()
    {
        ClearCapture();
        if (auto Window = Owner.Pin())
        {
            Window->GetOnWindowDeactivatedEvent().Remove(LostWindow);
            Window->GetOnWindowClosedEvent().Remove(ClosedWindow);
        }
        if (FSlateApplication::IsInitialized()) FSlateApplication::Get().OnApplicationActivationStateChanged().Remove(LostFocus);
        LostFocus.Reset();
        LostWindow.Reset();
        ClosedWindow.Reset();
        World.Reset();
        Owner.Reset();
        if (Current.IsValid()) Current->OnDrawn().Remove(VideoHook);
        VideoHook.Reset();
        if (Dock) { Dock->StopPreview(); Dock->AbortVoice(false); }
        if (Dock && Dock->RecordingGame()) Dock->AbortVideo(false);
        if (DockLayer && Current.IsValid()) Current->RemoveViewportWidgetContent(DockLayer.ToSharedRef());
        DockLayer.Reset();
        DockScale = 1.f;
        Dock.Reset();
        Current.Reset();
        Viewport.Reset();
    }

    TSharedPtr<SDPIScaler> DockLayer;
    float DockScale = 1.f;
    TSharedPtr<SWinkDock> Dock;
    TWeakObjectPtr<UGameViewportClient> Current;
    TWeakPtr<SViewport> Viewport;
    FDelegateHandle VideoHook;
    IConsoleObject* Command = nullptr;
    FTSTicker::FDelegateHandle Ticker;
    TWeakObjectPtr<UWorld> World;
    TWeakPtr<SWindow> Owner;
    TSharedPtr<FCapture, ESPMode::ThreadSafe> Pending;
    FDelegateHandle Readback, LostFocus, LostWindow, ClosedWindow;
    bool bInterrupted = false;
};

IMPLEMENT_MODULE(FWinkModule, Wink)
#endif
