#pragma once
#include "WinkBuild.h"

#if WINK_DEVELOPMENT
#include "WinkDraft.h"
#include "Framework/Text/PlainTextLayoutMarshaller.h"
#include "Framework/Text/SlateTextLayout.h"
#include "Framework/Text/SlateTextRun.h"
#include "Internationalization/BreakIterator.h"
#include "Internationalization/IBreakIterator.h"

// Slate shapes a whole line, even when it only measures one run. Keep its editable line and all text
// operations intact. Only drawing, measurement and hit testing use the bounded copy.
class FWinkTextRun final : public FSlateTextRun
{
public:
    FWinkTextRun(const TSharedRef<const FString>& Original, const FTextBlockStyle& Appearance, const FTextRange& Span)
        : FSlateTextRun(FRunInfo(), Original, Appearance, Span) {}

    TSharedRef<IRun> Clone() const override
    {
        return MakeShared<FWinkTextRun>(Text, Style, Range);
    }

    FVector2D Measure(int32 Start, int32 End, float Scale, const FRunTextContext& Context) const override
    {
        if (const auto* Run = Projection()) return Run->Measure(Start, End, Scale, Context);
        return FSlateTextRun::Measure(Start, End, Scale, Context);
    }

    int8 GetKerning(int32 Current, float Scale, const FRunTextContext& Context) const override
    {
        if (const auto* Run = Projection()) return Run->GetKerning(Current, Scale, Context);
        return FSlateTextRun::GetKerning(Current, Scale, Context);
    }

    int32 GetTextIndexAt(const TSharedRef<ILayoutBlock>& Block, const FVector2D& Position, float Scale,
        ETextHitPoint* const Hit) const override
    {
        if (const auto* Run = Projection()) return Run->GetTextIndexAt(Block, Position, Scale, Hit);
        return FSlateTextRun::GetTextIndexAt(Block, Position, Scale, Hit);
    }

    FVector2D GetLocationAt(const TSharedRef<ILayoutBlock>& Block, int32 Offset, float Scale) const override
    {
        if (const auto* Run = Projection()) return Run->GetLocationAt(Block, Offset, Scale);
        return FSlateTextRun::GetLocationAt(Block, Offset, Scale);
    }

    int32 OnPaint(const FPaintArgs& Args, const FTextArgs& Context, const FGeometry& Geo, const FSlateRect& Cull,
        FSlateWindowElementList& Canvas, int32 Layer, const FWidgetStyle& PaintStyle, bool Enabled) const override
    {
        if (const auto* Run = Projection()) return Run->OnPaint(Args, Context, Geo, Cull, Canvas, Layer, PaintStyle, Enabled);
        return FSlateTextRun::OnPaint(Args, Context, Geo, Cull, Canvas, Layer, PaintStyle, Enabled);
    }

private:
    mutable FString Snapshot;
    mutable TSharedPtr<FSlateTextRun> Display;

    const FSlateTextRun* Projection() const
    {
        if (Text->Len() <= 255)
        {
            Snapshot.Reset();
            Display.Reset();
            return nullptr;
        }
        // Slate edits the shared string in place. A pointer or length comparison misses replacements.
        if (Snapshot.Equals(*Text, ESearchCase::CaseSensitive))
        {
            if (Display && Display->GetTextRange() != Range) Display->SetTextRange(Range);
            return Display.Get();
        }
        Snapshot = *Text;
        Display.Reset();
        TSharedPtr<FString> Visual;
        const auto Boundaries = FBreakIterator::CreateCharacterBoundaryIterator();
        Boundaries->SetStringRef(Snapshot);
        int32 First = Boundaries->ResetToBeginning();
        for (int32 End = Boundaries->MoveToNext(); End != INDEX_NONE; End = Boundaries->MoveToNext())
        {
            if (End - First > 255)
            {
                if (!Visual) Visual = MakeShared<FString>(Snapshot);
                WinkDraft::BoundCluster(Visual->GetCharArray().GetData(), First, End);
            }
            First = End;
        }
        Boundaries->ClearString();
        if (Visual) Display = FSlateTextRun::Create(RunInfo, Visual.ToSharedRef(), Style, Range);
        return Display.Get();
    }
};

class FWinkTextMarshaller final : public FPlainTextLayoutMarshaller
{
public:
    void SetText(const FString& Source, FTextLayout& Target) override
    {
        const auto& Style = static_cast<FSlateTextLayout&>(Target).GetDefaultTextStyle();
        TArray<FTextRange> Spans;
        FTextRange::CalculateLineRangesFromString(Source, Spans);
        TArray<FTextLayout::FNewLineData> Lines;
        Lines.Reserve(Spans.Num());
        for (const auto& Span : Spans)
        {
            auto Line = MakeShared<FString>(Source.Mid(Span.BeginIndex, Span.Len()));
            TArray<TSharedRef<IRun>> Runs;
            Runs.Add(MakeShared<FWinkTextRun>(Line, Style, FTextRange(0, Line->Len())));
            Lines.Emplace(MoveTemp(Line), MoveTemp(Runs));
        }
        Target.AddLines(Lines);
    }
};
#endif
