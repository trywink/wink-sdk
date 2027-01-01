#include "../Wink/Source/Wink/Private/WinkPlacement.h"
#include "../Wink/Source/Wink/Private/WinkDraft.h"
#include "../Wink/Source/Wink/Private/WinkConnectionPath.h"
#include <cassert>
#include <limits>
#include <string>
#include <vector>

static void CheckLongClusters()
{
    // Editing keeps the original units. Only the copy handed to the glyph shaper is bounded.
    for (const int Count : {1, 254, 255, 256, 257, 2501})
    {
        const auto Draft = u"abc " + std::u16string(1, u'a') + std::u16string(Count - 1, u'\u0301') + u" שלום";
        auto Display = Draft;
        WinkDraft::BoundCluster(Display.data(), 4, 4 + Count);
        assert(Draft.size() == Display.size());
        assert(Display.substr(0, 4) == u"abc " && Display.substr(4 + Count) == u" שלום");
        if (Count <= 255) assert(Display == Draft);
        else
        {
            assert(Display.substr(4, 240) == Draft.substr(4, 240));
            assert(Display.substr(244, Count - 240) == std::u16string(Count - 240, u'\u200b'));
            assert(Draft[4 + Count - 1] == u'\u0301');
        }
    }

    auto Joined = std::u16string(238, u'a') + u"\u200d\U0001f469" + std::u16string(20, u'\u0301');
    WinkDraft::BoundCluster(Joined.data(), 0, static_cast<int>(Joined.size()));
    assert(Joined[237] == u'a' && Joined.substr(238) == std::u16string(23, u'\u200b'));
    auto Wide = std::u32string(239, U'a') + U"\U0001f469" + std::u32string(16, U'\u0301');
    WinkDraft::BoundCluster(Wide.data(), 0, static_cast<int>(Wide.size()));
    assert(Wide[239] == U'\U0001f469' && Wide.substr(240) == std::u32string(16, U'\u200b'));
}

int main()
{
    CheckLongClusters();
    const int Levels[] = {50, 50, 800, 0, 1000, 150, -2};
    std::vector<int> History;
    int Cursor = 0;
    auto Next = [&]{ return Levels[Cursor++]; };
    auto Append = [&](int Value){ History.push_back(Value); };
    assert(WinkDraft::DrainLevels(Next, Append)==0 && History==std::vector<int>({50,50,800}));
    assert(WinkDraft::DrainLevels(Next, Append)==-2 && History==std::vector<int>({50,50,800,1000,150}));
    assert(WinkDraft::DrainLevels([]{return -1;}, Append)==-1 && History.size()==5);
    History.clear();
    assert(WinkDraft::DrainLevels([]{return 20;}, Append)==0 && History.size()==64);
    WinkDraft::Zone area;
    assert(area.Mark(10,10,12,16,320,568) && !area.Dragged);
    assert(!area.Mark(10,10,9,180,320,568) && area.Dragged);
    assert(!area.Mark(10,10,10,10,320,568) && area.Dragged);
    assert(!area.Mark(10,10,33,66,320,568));
    assert(area.Mark(34,34,10,10,320,568));
    assert(area.Pixels(320,568,true).W==0 && area.Pixels(320,568,false).W==24);
    const auto zone=area.Pixels(640,1136,true);
    assert(zone.X==20 && zone.Y==20 && zone.W==48 && zone.H==48);
    assert(area.Mark(-8,0,320,590,320,568) && area.Pixels(960,1704,true).H==1704);
    assert(WinkConnection::PulseOffset(0, false) == -4);
    assert(WinkConnection::PulseOffset(1.35, false) == 4);
    assert(WinkConnection::PulseOffset(2.7, true) == -2);
    using WinkConnection::Path;
    using LinkState = WinkConnection::State;
    const auto Waiting = Path("live", "waitingForStatus", false);
    assert(Waiting.Cloud == LinkState::Online && Waiting.Computer == LinkState::Online && Waiting.Agent == LinkState::Checking);
    const auto Resting = Path("resting", "green", false);
    assert(Resting.Cloud == LinkState::Online && Resting.Computer == LinkState::Online && Resting.Agent == LinkState::Ready);
    assert(!WinkConnection::CanPulse("resting", Resting));
    assert(WinkConnection::CanPulse("live", Path("live", "green", false)));
    assert(!WinkConnection::CanPulse("live", Path("live", "red", false)));
    assert(Path("resting", "orange", false).Computer == LinkState::Offline);
    assert(Path("resting", "yellow", false).Agent == LinkState::Inactive);
    assert(Path("resting", "echo", false).Agent == LinkState::Echo);
    assert(Path("resting", "checking", false).Cloud == LinkState::Unknown);
    assert(Path("resting", "", false).Agent == LinkState::Unknown);
    assert(Path("resting", "green", true).Cloud == LinkState::Offline);
    assert(Path("checking", "red", false).Cloud == LinkState::Offline);
    assert(Path("live", "checking", false).Cloud == LinkState::Unknown);
    assert(Path("live", "orange", false).Computer == LinkState::Offline);
    assert(Path("live", "yellow", false).Agent == LinkState::Inactive);
    assert(Path("live", "echo", false).Agent == LinkState::Echo);
    assert(Path("live", "green", false).Agent == LinkState::Ready);
    assert(Path("live", "green", true).Cloud == LinkState::Offline);

    const auto Free = WinkPlacement::InboxInsets({});
    assert(Free.Left == 16 && Free.Top == 8 && Free.Right == 16 && Free.Bottom == 12);
    const auto Notch = WinkPlacement::InboxInsets({27, 24, 4, 17});
    assert(Notch.Left == 27 && Notch.Top == 32 && Notch.Right == 16 && Notch.Bottom == 29);
    assert(WinkPlacement::InboxWidth(320, {}) == 288);
    assert(WinkPlacement::InboxWidth(390, {}) == 358);
    assert(WinkPlacement::InboxWidth(390, {27,24,4,17}) == 347);
    assert(WinkPlacement::InboxWidth(1200, {}) == 440);
    assert(WinkPlacement::InboxWidth(280, {}) == 280);

    // Width left after the sheet, group padding and the two gaps.
    const auto Tight = WinkPlacement::InboxTabs(252, 51, 82, 107);
    assert(Tight.All == 63 && Tight.Send == 82 && Tight.Progress == 107);
    const auto Roomy = WinkPlacement::InboxTabs(330, 51, 82, 107);
    assert(Roomy.All == 110 && Roomy.Send == 110 && Roomy.Progress == 110);
    assert(!WinkPlacement::InboxTabs(252, 64, 82, 122).Fits);
    WinkPlacement::Position Place;
    const auto Mini = Place.Shape(390,844,{},true);
    assert(!Mini.Flat && Mini.Width == 72 && Mini.Height == 240);
    const auto Low = Place.Shape(844,160,{},true);
    assert(Low.Flat && Low.Height == 72 && Low.Width == 240);
    using Drawing = WinkPlacement::Position::DrawingBar;
    static_assert(Drawing::Gap == 4 && Drawing::Margin == 8 && Drawing::CompactPad == 6);
    static_assert(Drawing::CompactLength == 232 && Drawing::Length == 240);
    const auto CompactDrawing = Place.Shape(568,320,{},true);
    assert(!CompactDrawing.Flat && CompactDrawing.Compact && CompactDrawing.Height == 232);
    assert(Drawing::Circle(CompactDrawing) == 44 && Drawing::Circle(Mini) == 48);
    assert(Place.Shape(692,247,{},true).Flat && !Place.Shape(692,248,{},true).Flat);
    assert(Place.Shape(692,267,{0,10,0,10},true).Flat && !Place.Shape(692,268,{0,10,0,10},true).Flat);
    assert(Place.Shape(692,435,{},true).Compact && !Place.Shape(692,436,{},true).Compact);
    const auto Narrow = Place.Shape(240,180,{},true);
    assert(Narrow.Flat && Narrow.Width == 208 && Drawing::Circle(Narrow) < 38);
    assert(3 * Drawing::Circle(Narrow) + 2 * Drawing::Gap + 2 * Drawing::Pad + 3 * Drawing::Margin + Drawing::Mark == Narrow.Width);
    assert(!Low.Reverse && Drawing::Circle(Low) == 48);
    WinkPlacement::Position UpperLeft;
    UpperLeft.Drag(24,56,320);
    assert(UpperLeft.Shape(320,200,{},true).Reverse && UpperLeft.Shape(320,320,{},true).Reverse);
    assert(Place.Shape(568,320,{}).Flat && Place.Shape(568,320,{}).Height == 72);
    const auto MiniAt = Place.Bar(390,844,{},true);
    assert(MiniAt.Left + Mini.Width <= 390 - 8 && MiniAt.Top + Mini.Height <= 844 - 8);
    const WinkPlacement::Insets Safe{10, 20, 30, 40};
    const auto Default = Place.Center(1200, 675, {});
    assert(Default.X == 1152 && Default.Y == 540);
    assert(Place.Center(1200, 900, Safe).Y == 720);
    assert(Place.Center(1200, 320, Safe).Y == 232);
    assert(Place.Center(1200, 320, Safe).X == 1122);
    const auto Open = Place.Bar(1200, 675, {});
    assert(Open.Left + 36 == Default.X && Open.Top + 384 == Default.Y);
    assert(Place.Bar(1200, 450, Safe).Top == 44);
    assert(Place.Center(1200, 675, {}).Y == Default.Y);
    assert(Place.Bar(691, 344, {}).Left == 279);
    assert(std::abs(Place.Bar(691,344,{}).Top - 239.2)<0.001);
    Place.Drag(0,0,691);
    assert(Place.Bar(691,344,{}).Left == 12);
    assert(Place.Bar(691,600,{}).Top == 12);
    Place.Drag(60, 300, 1200);
    assert(Place.Center(1200, 675, Safe).X == 58);
    assert(Place.Center(1200, 900, Safe).Y == 300);
    assert(Place.Bar(1200, 675, Safe).Top == 207);
    assert(Place.Center(1200, 200, Safe).Y == 112);
    assert(Place.Center(1200, 675, Safe).Y == 300);
    Place.Drag(1190, 0, 1200);
    assert(Place.Center(1200, 675, Safe).Y == 68);
    assert(Place.Center(1200, 675, Safe).X == 1122);
    assert(Place.Center(40, 40, {}).Y == 48);

    using namespace WinkDraft;
    assert(Remaining(0,0).Left == 280);
    assert(Remaining(3, 5, 4, 5).Left == 0 && Remaining(3, 5, 4, 5).Bytes);
    assert(Remaining(5, 7, 4, 5).Left == -1 && !Remaining(5, 7, 4, 5).Bytes);
    assert(Remaining(3, 7, 4, 5).Left == -2 && Remaining(3, 7, 4, 5).Limit == 5);
    assert(Remaining(4, 5, 4, 5).Left == 0 && Remaining(4, 5, 4, 5).Limit == 4);
    assert(Remaining(280, 5000).Left == 0 && !Remaining(280,5000).Bytes);
    assert(Remaining(279,5001).Bytes && Remaining(279,5001).Left == -1);
    assert(!Remaining(281,5002).Bytes && Remaining(281,5002).Left == -1);
    assert(Remaining(275,4999).Bytes && Remaining(275,4999).Left == 1);
    State Draft;
    assert(Draft.Current == Mode::Folded);
    Draft.Add(0.1f, 0.1f, true);
    assert(Draft.Points == 0);
    Draft.Current = Mode::Drawing;
    Draft.Add(std::numeric_limits<float>::quiet_NaN(), 0, true);
    assert(Draft.Points == 0);
    Draft.Add(-1, .25f, true);
    Draft.Add(2, .25f, false);
    Draft.Add(.5f, .8f, true);
    assert(Draft.Strokes.size() == 2 && Draft.Points == 3);
    assert(Draft.RequestCapture() && !Draft.RequestCapture());
    Draft.Captured(false);
    assert(Draft.Current == Mode::Bar && Draft.Points == 3 && !Draft.HasPicture);
    assert(Draft.CanDraw() && Draft.CanCapture());
    Draft.Captured(true); // A stale completion must not open the editor.
    assert(Draft.Current == Mode::Bar && !Draft.HasPicture);
    assert(Draft.RequestCapture());
    std::vector<bool> Drawn(200 * 100);
    Paint(Draft, 200, 100, 1, [&](int I){ Drawn.at(I) = true; });
    assert(Drawn[25 * 200] && Drawn[25 * 200 + 199] && Drawn[80 * 200 + 100]);
    assert(!Drawn[50 * 200 + 100] && !Drawn[0]);
    Draft.Captured(true);
    assert(Draft.Current == Mode::Writing && Draft.HasPicture && !Draft.Points && Draft.Strokes.empty());
    Draft.Current = Mode::Folded;
    assert(!Draft.RequestCapture());
    Draft.Current = Mode::Bar;
    assert(!Draft.CanDraw() && !Draft.CanCapture());
    Draft.Current = Mode::Drawing;
    Draft.Add(0.2f, 0.3f, true);
    assert(!Draft.Points && Draft.Strokes.empty());
    Draft.HasPicture = false;
    assert(Draft.CanBeginStroke());
    Draft.Add(.5f,.5f,true);
    Draft.Add(.5f,.5f,false);
    assert(Draft.Points == 1 && Draft.Strokes.back().size() == 1);
    Draft.Erase();
    for (int I = 0; I < 9000; ++I) Draft.Add(float(I)/9000,0,I == 0);
    assert(Draft.Points == 8192);
    Draft.Erase();
    for (int I = 0; I < 300; ++I) Draft.Add(0,0,true);
    assert(Draft.Strokes.size() == 256 && !Draft.CanBeginStroke());
    Draft.Add(.5f,.5f,true);
    Draft.Add(.6f,.6f,false);
    assert(Draft.Points == 256 && Draft.Strokes.back().size() == 1);
    Draft.Erase();
    for (int I = 0; I < 1000; ++I) Draft.Add(float(I % 2), 0, I == 0);
    assert(Draft.Travel == 32.f && Draft.Points == 33);
    assert(!Fits(0, 10) && !Fits(8193, 10) && !Fits(4097,4096) && Fits(4096,4096));
    Paint(Draft, 0, 10, 1, [](int){ assert(false); });
}
