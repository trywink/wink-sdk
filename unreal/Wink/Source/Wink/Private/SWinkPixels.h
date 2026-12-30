#pragma once
#include "WinkBuild.h"

#if WINK_DEVELOPMENT
#include "Brushes/SlateDynamicImageBrush.h"
#include "Rendering/DrawElements.h"
#include "Widgets/SLeafWidget.h"

// Encoded sRGB bytes already describe the display values. Avoid Slate's display
// gamma curve, which is not the inverse of hardware sRGB texture decoding.
class SWinkPixels final : public SLeafWidget
{
public:
    SLATE_BEGIN_ARGS(SWinkPixels) {}
        SLATE_ATTRIBUTE(const FSlateBrush*, Image)
    SLATE_END_ARGS()
    void Construct(const FArguments& Args) { Image = Args._Image; }

    FVector2D ComputeDesiredSize(float) const override
    {
        const auto* Source = Image.Get();
        return Source ? FVector2D(Source->GetImageSize()) : FVector2D::ZeroVector;
    }

    int32 OnPaint(const FPaintArgs&, const FGeometry& Geo, const FSlateRect&, FSlateWindowElementList& Out,
        int32 Layer, const FWidgetStyle&, bool) const override
    {
        if (const auto* Source = Image.Get())
            FSlateDrawElement::MakeBox(Out,Layer,Geo.ToPaintGeometry(),Source,ESlateDrawEffect::NoGamma,FLinearColor::White);
        return Layer;
    }
private:
    TAttribute<const FSlateBrush*> Image;
};
#endif
