#pragma once
#include "WinkBuild.h"

#if WINK_DEVELOPMENT
#include "WinkDraft.h"
#include "Rendering/DrawElements.h"
#include "Brushes/SlateRoundedBoxBrush.h"
#include "Widgets/SLeafWidget.h"

class SWinkInk final : public SLeafWidget
{
public:
    SLATE_BEGIN_ARGS(SWinkInk) {}
    SLATE_END_ARGS()

    void Construct(const FArguments&, TSharedRef<WinkDraft::State> InDraft) { Draft = InDraft; }

    FVector2D ComputeDesiredSize(float) const override { return FVector2D::ZeroVector; }

    int32 OnPaint(const FPaintArgs&, const FGeometry& Geo, const FSlateRect&, FSlateWindowElementList& Out,
        int32 Layer, const FWidgetStyle& Style, bool) const override
    {
        const FVector2D Size = Geo.GetLocalSize();
        for (const auto& Line : Draft->Strokes)
        {
            TArray<FVector2f> Points;
            for (auto P : Line)
            {
                const FVector2f Position(float(P.X * Size.X), float(P.Y * Size.Y));
                if (!Points.Num() || (Position - Points.Last()).SizeSquared() >= 0.25f) Points.Add(Position);
            }
            if (Points.Num() == 1)
            {
                const FSlateLayoutTransform At(Points[0] - FVector2f(1.5f, 1.5f));
                FSlateDrawElement::MakeBox(Out, Layer, Geo.ToPaintGeometry(FVector2f(3.f,3.f), At), &Dot,
                    ESlateDrawEffect::None, Style.GetColorAndOpacityTint() * Dot.GetTint(Style));
            }
            if (Points.Num() > 1)
                FSlateDrawElement::MakeLines(Out, Layer, Geo.ToPaintGeometry(), MoveTemp(Points), ESlateDrawEffect::None,
                    FLinearColor::FromSRGBColor(FColor(255, 61, 139)), true, 3.f);
        }
        const auto& Area = Draft->Area;
        if (Draft->Current == WinkDraft::Mode::Choosing)
        {
            FSlateDrawElement::MakeBox(Out, ++Layer, Geo.ToPaintGeometry(), &Shade,
                ESlateDrawEffect::None, Style.GetColorAndOpacityTint() * Shade.GetTint(Style));
        }
        if (Area.Dragged)
        {
            TArray<FVector2f> Frame{{Area.Left,Area.Top},{Area.Right,Area.Top},{Area.Right,Area.Bottom},
                {Area.Left,Area.Bottom},{Area.Left,Area.Top}};
            FSlateDrawElement::MakeLines(Out, ++Layer, Geo.ToPaintGeometry(), MoveTemp(Frame), ESlateDrawEffect::None,
                FLinearColor::FromSRGBColor(FColor(255,61,139)), true, 2.f);
        }
        return Layer;
    }

    FReply OnMouseButtonDown(const FGeometry& Geo, const FPointerEvent& Event) override
    {
        if (Event.GetEffectingButton() != EKeys::LeftMouseButton) return FReply::Unhandled();
        // Keep the entire gesture in Slate even when the ink budget is exhausted.
        Add(Geo, Event, true);
        return FReply::Handled().CaptureMouse(SharedThis(this));
    }

    FReply OnMouseMove(const FGeometry& Geo, const FPointerEvent& Event) override
    {
        if (!HasMouseCapture()) return FReply::Unhandled();
        Add(Geo, Event, false);
        return FReply::Handled();
    }

    FReply OnMouseButtonUp(const FGeometry& Geo, const FPointerEvent& Event) override
    {
        if (!HasMouseCapture() || Event.GetEffectingButton() != EKeys::LeftMouseButton) return FReply::Unhandled();
        Add(Geo, Event, false);
        return FReply::Handled().ReleaseMouseCapture();
    }

private:
    void Add(const FGeometry& Geo, const FPointerEvent& Event, bool Begin)
    {
        const FVector2D Size = Geo.GetLocalSize(), P = Geo.AbsoluteToLocal(Event.GetScreenSpacePosition());
        if (Size.X > 0 && Size.Y > 0) Draft->Add(float(P.X / Size.X), float(P.Y / Size.Y), Begin);
        Invalidate(EInvalidateWidgetReason::Paint);
    }
    FSlateRoundedBoxBrush Shade{FLinearColor(0,0,0,.35f),0.f};
    FSlateRoundedBoxBrush Dot{FLinearColor::FromSRGBColor(FColor(255,61,139)), 1.5f};
    TSharedPtr<WinkDraft::State> Draft;
};
#endif
