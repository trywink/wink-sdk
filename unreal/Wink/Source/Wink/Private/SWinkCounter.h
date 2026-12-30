#pragma once
#include "WinkBuild.h"

#if WINK_DEVELOPMENT
#include "WinkDraft.h"
#include "Rendering/DrawElements.h"
#include "Widgets/SLeafWidget.h"

// The nearer of the current character and UTF-8 limits. Never truncate a local draft.
class SWinkCounter final : public SLeafWidget
{
public:
    SLATE_BEGIN_ARGS(SWinkCounter) {}
    SLATE_END_ARGS()
    void Construct(const FArguments&) {}

    void Update(WinkDraft::Balance InBalance)
    {
        Balance = InBalance;
        Invalidate(EInvalidateWidgetReason::Paint);
    }

    FVector2D ComputeDesiredSize(float) const override { return FVector2D(34,34); }

    int32 OnPaint(const FPaintArgs&, const FGeometry& Geo, const FSlateRect&, FSlateWindowElementList& Out,
        int32 Layer, const FWidgetStyle&, bool) const override
    {
        const float Radius = Balance.Left <= 0 ? 16.f : Balance.Left <= 20 ? 13.f : 10.f;
        const float Used = 1.f - FMath::Clamp(float(Balance.Left) / float(Balance.Limit), 0.f, 1.f);
        const auto Ring = [&](float Fraction, FColor Tint, int Offset)
        {
            if (Fraction <= 0) return;
            TArray<FVector2f> Points;
            for (int I = 0; I <= 64; ++I)
            {
                const float Angle = 2.f * PI * Fraction * I / 64.f;
                Points.Emplace(17.f + Radius * FMath::Sin(Angle), 17.f - Radius * FMath::Cos(Angle));
            }
            FSlateDrawElement::MakeLines(Out, Layer + Offset, Geo.ToPaintGeometry(), MoveTemp(Points),
                ESlateDrawEffect::None, FLinearColor::FromSRGBColor(Tint), true, 2.f);
        };
        Ring(1.f, FColor(230,224,215), 0);
        Ring(Used, Balance.Left <= 0 ? FColor(220,38,38) :
            Balance.Left <= 20 ? FColor(217,119,6) : FColor(255,61,139), 1);
        return Layer + 1;
    }

private:
    WinkDraft::Balance Balance;
};
#endif
