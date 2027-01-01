using System;
using System.Collections.Generic;
using System.Globalization;
using System.Linq;
using TryWink;
using Item = TryWink.NativeClient.Item;

internal static class Local
{
    private static void Check(bool ok, string description)
    {
        if (!ok) throw new Exception(description);
        Console.WriteLine("PASS " + description);
    }

    private static uint Pixel(Art a, int x, int y)
    {
        int p = 4 * (x + (a.Size - 1 - y) * a.Size);
        return (uint)(a.Pixels[p] << 24 | a.Pixels[p + 1] << 16 | a.Pixels[p + 2] << 8 | a.Pixels[p + 3]);
    }

    private static void Artwork()
    {
        CultureInfo.CurrentCulture = CultureInfo.GetCultureInfo("es-ES");
        var right = Art.Mark(false, false);
        var left = Art.Mark(true, false);
        Check(right.Size == 128 && Pixel(right, 0, 0) == 0 && Pixel(right, 64, 32) == Art.Ink, "transparent inset and ink body");
        Check(Pixel(right, 12, 12) == Art.Ink && Pixel(left, 12, 12) == 0 && Pixel(left, 115, 12) == Art.Ink,
            "only the body points to the other edge");
        foreach (var mark in new[] { right, left })
            Check(Pixel(mark, 88, 50) == Art.Pink && Pixel(mark, 51, 79) == Art.Paper, "upright W and pink dot");
        var close = Art.Mark(false, true);
        Check(Pixel(close, 64, 32) == Art.Pink && Pixel(close, 65, 65) == Art.Ink, "close mark");
        var tick = Art.Mask(Art.Check, 3, 18);
        Check(tick.Size == 36 && tick.Pixels.Where((_, i) => i % 4 == 3).Any(a => a > 0 && a < 255),
            "the 18-point inbox check has native 2x coverage and antialiased edges");
        foreach (bool desktop in new[] { false, true })
        {
            var display = Art.DisplayMask(desktop);
            Check(display.Size == 40 && Pixel(display, 20, 15) == 0xFFFFFF66 &&
                (Pixel(display, 0, 0) & 255) == 0 && Pixel(display, 20, desktop ? 25 : 3) == 0xFFFFFFFF,
                "connection display has a translucent screen and opaque frame at 2x");
        }
        var stars = Art.Sparkles();
        Check(stars.Size == 40 && Pixel(stars, 23, 25) == 0xFFFFFFFF && Pixel(stars, 11, 13) == 0xFFFFFFFF &&
            (Pixel(stars, 5, 25) & 255) == 0, "agent sparkles have filled centres and transparent gaps");
        Check(Art.Dismiss(3).Size == 60 && Art.DisplayMask(false, 3).Size == 60 &&
            Art.Sparkles(3).Size == 60 && Art.Mask(Art.Check, 3, 18, 3).Size == 54, "3x masks resolve at native size");
        var dismiss = Art.Dismiss();
        Check(dismiss.Size == 40 && Pixel(dismiss, 20, 20) == Art.Ink &&
            dismiss.Pixels.Where((_, i) => i % 4 == 3).Distinct().Count() >= 5, "dismiss diagonals retain fractional coverage at 2x");
        var disabledRecord = Art.Icon(Art.Record, Art.Muted);
        Check(Pixel(disabledRecord, 24, 24) == Art.Muted && Pixel(Art.Icon(Art.Record), 24, 24) == Art.Pink,
            "a disabled recording control cannot show a live pink dot");
        var images = new HashSet<string>();
        foreach (string path in new[] { Art.Capture, Art.Record, Art.Draw, Art.Erase, Art.Chat, Art.Inbox, Art.Check })
        {
            var icon = Art.Icon(path);
            int pixels = icon.Pixels.Where((_, i) => i % 4 == 3).Count(alpha => alpha == 255);
            Check(pixels > 80 && pixels < 1300 && images.Add(Convert.ToBase64String(icon.Pixels)), "distinct visible action icon");
        }
    }

    private static void ZoneCases()
    {
        foreach (bool capture in new[] { true, false })
        {
            string tool = capture ? "Capture" : "Record";
            var trace = new MovieZone.Trace();
            bool Finish(float x, float y, out MovieZone? selected) =>
                trace.Finish(x, y, 7, 9, 640, 1136, 2, capture, out selected);

            Check(!Finish(32, 54, out _), tool + " cannot acquire without a press");
            trace.Begin(32, 54);
            Check(Finish(32, 54, out var whole) && whole == null && !Finish(32, 54, out _),
                tool + " accepts a still tap exactly once");
            trace.Begin(32, 54);
            Check(Finish(38, 61, out whole) && whole == null, tool + " treats movement under ten points as a tap");
            trace.Begin(32, 54);
            Check(!Finish(38, 62, out _), tool + " rejects a ten-point line");
            trace.Begin(32, 54);
            trace.Move(192, 214);
            Check(!Finish(32, 54, out _), tool + " cannot turn an excursion into a tap");
            trace.Begin(32, 54);
            trace.Move(192, 214);
            trace.Cancel();
            Check(!Finish(192, 214, out _) && !Finish(32, 54, out _),
                tool + " cancellation discards both a pending area and late release");
            trace.Begin(120, 110);
            Check(Finish(40, 50, out var crop) && crop is MovieZone zone && zone.X == 87 && zone.Y == 925 &&
                zone.Width == 160 && zone.Height == 120, tool + " accepts the next reverse selection after cancel");
        }
        var pick = new MovieZone.Trace();
        pick.Begin(34, 34);
        Check(pick.Finish(10, 10, 0, 0, 320, 568, 1, true, out var still) && still is MovieZone area &&
            area.X == 10 && area.Y == 534 && area.Width == 24 && area.Height == 24,
            "a 24-point still at 1x does not require the movie encoder minimum");
        pick.Begin(34, 34);
        Check(!pick.Finish(10, 10, 0, 0, 320, 568, 1, false, out _), "video still requires 32 pixels");
        pick.Begin(40, 40);
        Check(!pick.Finish(17, 200, 0, 0, 960, 1704, 3, true, out _), "a narrow still must not expand to the full view");
        pick.Begin(40, 40);
        Check(pick.Finish(-20, -40, 11, 12, 960, 1704, 3, true, out var edge) &&
            edge is MovieZone clipped && clipped.X == 11 && clipped.Y == 1596 && clipped.Width == 120 && clipped.Height == 120,
            "a 3x capture clips to the view with safe insets");
        var rows = Enumerable.Range(0, 20).ToArray();
        Check(new MovieZone(1, 1, 2, 3).Extract(rows, 5, 4).SequenceEqual(new[] { 6, 7, 11, 12, 16, 17 }),
            "a still keeps only the selected pixels in bottom-first order");
        bool invalid = false;
        try { new MovieZone(3, 0, 3, 3).Extract(rows, 5, 4); }
        catch (ArgumentOutOfRangeException) { invalid = true; }
        Check(invalid, "a stale crop cannot wrap into the next row or fall back to the full view");
    }

    private static void Geometry()
    {
        ZoneCases();
        Check(Bar.InboxTabs(302, 58, 91, 113) == (94.5f, 94.5f, 113f),
            "390-point inbox shares remaining space equally around the widest tab");
        Check(Bar.InboxTabs(236, 49, 80, 107) == (49f, 80f, 107f),
            "compact inbox respects two wide labels at the exact fit");
        Check(Bar.InboxTabs(235, 49, 80, 107) == null, "select a smaller style before clipping labels");
        Check(Bar.InboxTabs(384, 111, 95, 106) == (128f, 128f, 128f), "wide inbox gives each tab a third");
        Check(Bar.InboxTabs(240, 98, 54, 74) == (98f, 68f, 74f), "the first tab can have the widest count");
        Check(Bar.InboxFrame(320, 0, 0) == (16f, 288f), "compact inbox keeps both side margins");
        Check(Bar.InboxFrame(342, 40, 8) == (0f, 334f) && Bar.InboxFrame(342, 8, 40) == (8f, 334f),
            "390-point inbox only adds the missing margin on each safe edge");
        Check(Bar.InboxFrame(752, 40, 8) == (152f, 440f), "wide inbox centres within the remaining width");
        Check(!MovieZone.Dragged(6, 7) && MovieZone.Dragged(6, 8), "area selection keeps the ten-point tap threshold");
        Check(MovieZone.Crop(10, 10, 33, 80, 0, 0, 960, 1704, 3) == null &&
            MovieZone.Crop(10, 10, 38, 80, 0, 0, 320, 568, 1) == null, "never widen a line or an undersized video");
        var crop = MovieZone.Crop(120, 110, 40, 50, 7, 9, 640, 1136, 2);
        Check(crop is MovieZone c && c.X == 87 && c.Y == 925 && c.Width == 160 && c.Height == 120,
            "reverse drag respects safe insets and bottom-up pixels");
        var edge = MovieZone.Crop(-10, 530, 80, 600, 0, 0, 960, 1704, 3);
        Check(edge is MovieZone e && e.X == 0 && e.Y == 0 && e.Width == 240 && e.Height == 114,
            "area is clipped to the rendered viewport at 3x");
        var pillL = Bar.RecordingPill(48, 64, true);
        var pillR = Bar.RecordingPill(272, 64, false);
        Check(pillL.X - 80 == 12 && 240 - pillR.X - pillR.Width == 12 && pillR.Y == 49 && pillR.Height == 30 && pillR.Width == 62,
            "recording label leaves 12 points beyond either mark, clear of the game");
        Check(Bar.WaveSlots(44) == 6 && Bar.WaveSlots(51) == 6 && Bar.WaveSlots(52) == 7 &&
            Bar.WaveSlots(264) == 33, "each four-point voice bar has four points of spacing");
        Check(Bar.WaveHeight(-1, 56) == 8 && Bar.WaveHeight(.5f, 56) == 32 && Bar.WaveHeight(1, 44) == 44 &&
            Bar.WaveHeight(2, 56) == 56, "voice levels fit both waveform sizes, including unheard bars");
        Check(Bar.Density(960, 1704, 400) == 3 && Bar.Density(2532, 1170, 460) == 3 &&
            Bar.Density(960, 1704, 213) == 2 && Bar.Density(780, 1688, 460) == 2, "3x requires both density and room");
        Check(Bar.Density(960, 1704, 288, 3) == 3 && Bar.Density(1704, 960, 288, 3) == 3 &&
            Bar.Density(960, 1704, 460, 2) == 2, "WebGL uses the real backing ratio for a full 3x viewport");
        Check(Bar.Density(640, 1136, 192, 2) == 2 && Bar.Density(320, 568, 96, 1) == 1 &&
            Bar.Density(959, 1704, 288, 3) == 2 && Bar.Density(960, 1439, 288, 3) == 2,
            "browser density preserves both minimum viewport dimensions");
        Check(Bar.Density(691, 344, 220) == 1, "small editor viewport");
        Check(Bar.Density(320, 568, 213) == 1 && Bar.Density(390, 844, 213) == 1, "phone-sized render keeps its logical pixels");
        Check(Bar.Density(640, 1136, 213) == 2 && Bar.Density(780, 1688, 213) == 2 &&
            Bar.Density(1136, 640, 213) == 2, "dense phone renders keep their logical size in either orientation");
        Check(Bar.Density(640, 1136, 96) == 1 && Bar.Density(780, 680, 213) == 1, "low DPI and small game views stay at 1x");
        Check(Bar.Density(1920, 1080, 96) == 1, "full HD desktop");
        Check(Bar.Density(3840, 2160, 0) == 2 && Bar.Density(1080, 1920, 390) == 2, "large and dense renders");
        Check(Bar.Mark == 64 && Bar.Center - Bar.Mark / 2 == 16, "folded mark and safe-area margin");
        var initial = default(Bar.Placement);
        float markY = initial.Y(600, 0, 1, 600);
        Check(!initial.Left && initial.X(800) == 752 && markY == 480, "right edge and four fifths of game height");
        Check(initial.Y(1000, 70, 1, 870) == 730, "asymmetric insets use full game height");
        Check(initial.Y(1000, 70, 1, 700) == 652 && initial.Y(1000, 780, 1, 200) == 48,
            "both safe edges clamp the center");
        Check(initial.Y(300, 20, .5f, 500) == 440, "scaled safe-area coordinates");
        Check(initial.Y(196, 0, 1, 196) == 148 && initial.Y(900, 0, 1, 900) == 720,
            "resizing restores the default after a clamp");
        var dragged = new Bar.Placement(50, 174, 800, 600);
        Check(dragged.Left && dragged.X(800) == 48 && dragged.Y(600, 0, 1, 600) == 174 &&
            dragged.Y(1000, 70, 1, 896) == 248, "dragged side and relative safe travel survive resize");
        Check(new Bar.Placement(799, -20, 800, 600).Y(600, 0, 1, 600) == 48 &&
            new Bar.Placement(799, 700, 800, 600).Y(600, 0, 1, 600) == 552, "drag clamps to safe travel");
        var bar = new Bar(800, 600, initial.Left, markY);
        Check(bar.Y + bar.Height - 36 == markY, "capsule close center tracks the folded mark");
        var moved = new Bar(800, 600, dragged.Left, dragged.Y(600, 0, 1, 600));
        Check(moved.Y + 36 == 174 && dragged.Y(600, 0, 1, 600) == 174, "fitting the capsule preserves the dragged mark");
        Check(bar.Width == 72 && bar.Height == 420 && bar.X + 36 == 800 - 48, "full capsule and center");
        Check(bar.Group(false).Width == 56 && bar.Group(false).Height == 108 &&
            bar.Group(true).Y - bar.Group(false).Y == 116, "paired groups and eight-point gap");
        var tools = new[] { Bar.Tool.Capture, Bar.Tool.Record, Bar.Tool.Draw, Bar.Tool.Erase, Bar.Tool.Chat, Bar.Tool.Inbox, Bar.Tool.Close };
        var offsets = new[] { 12, 64, 128, 180, 240, 296, 356 };
        for (int i = 0; i < tools.Length; i++)
        {
            var r = bar.Button(tools[i]);
            Check((int)tools[i] == i && r.Y - bar.Y == offsets[i] && r.Width == (i == 6 ? 56 : 48) && r.Width == r.Height,
                "position and size of " + tools[i]);
        }
        int drawingLayouts = 0;
        foreach (int width in new[] { 240, 260, 272, 320, 568, 692 })
        foreach (int height in new[] { 180, 200, 225, 226, 247, 248, 320, 367, 368, 435 })
        foreach (bool left in new[] { true, false })
        foreach (float y in new[] { 48f, height - 48f })
        {
            var mini = new Bar(width, height, left, y, true);
            bool flat = height < 248;
            var group = mini.Group(false);
            var mark = mini.Button(Bar.Tool.Close);
            float Start(Bar.Bounds b) => flat ? b.X : b.Y;
            float Length(Bar.Bounds b) => flat ? b.Width : b.Height;
            float End(Bar.Bounds b) => Start(b) + Length(b);
            bool Near(float value, float expected) => Math.Abs(value - expected) < .01f;
            float slotGap = Math.Max(Start(mark) - End(group), Start(group) - End(mark)) + 4;
            if (mini.Flat != flat || mini.Width != (flat ? Math.Min(240, width - 32) : 72) ||
                mini.Height != (flat ? 72 : 232) || !Near(slotGap, 8) ||
                mini.X < 0 || mini.Y < 8 || mini.X + mini.Width > width || mini.Y + mini.Height > height - 8)
                throw new Exception("Drawing group or mark lies outside the compact capsule");
            var draw = mini.Button(Bar.Tool.Draw);
            var erase = mini.Button(Bar.Tool.Erase);
            var chat = mini.Button(Bar.Tool.Chat);
            float inset = flat ? 4 : 6;
            if (!Near(Start(draw) - Start(group), inset) || !Near(End(group) - End(chat), inset) ||
                !Near(Start(erase) - End(draw), 4) || !Near(Start(chat) - End(erase), 4) ||
                !Near(Length(draw), flat ? (mini.Width - 96) / 3 : 44) ||
                !Near(flat ? draw.Y - group.Y : draw.X - group.X, 4))
                throw new Exception("Drawing circles must remain centered and four points apart");
            drawingLayouts++;
        }
        Check(drawingLayouts == 240, "240 compact drawing layouts preserve mark and circle spacing");
        int layouts = 0;
        foreach (int width in new[] { 280, 320, 390, 439, 440, 800 })
        foreach (int height in new[] { 196, 320, 367, 368, 435, 436, 600 })
        foreach (bool left in new[] { true, false })
        foreach (float position in new[] { 0f, .5f, 1f })
        {
            var b = new Bar(width, height, left, Bar.Center + position * (height - 2 * Bar.Center));
            if (b.Flat != (height < 368) || b.Compact != (height >= 368 && height < 436) ||
                b.X < 7.99f || b.Y < 7.99f || b.X + b.Width > width - 7.99f || b.Y + b.Height > height - 7.99f)
                throw new Exception("Capsule outside safe area");
            float previous = 0;
            var reverse = b.Flat ? left : position <= .5f;
            int[] order = reverse ? new[] { 6, 5, 4, 2, 3, 0, 1 } : new[] { 0, 1, 2, 3, 4, 5, 6 };
            var close = b.Button(Bar.Tool.Close);
            if (b.Flat && Math.Abs(close.X + 28 - (left ? 48 : width - 48)) > .01f)
                throw new Exception("Close must stay centered on the dock");
            foreach (var tool in order.Select(i => tools[i]))
            {
                var r = b.Button(tool);
                if (r.X < b.X || r.Y < b.Y || r.X + r.Width > b.X + b.Width || r.Y + r.Height > b.Y + b.Height ||
                    (b.Flat ? r.X : r.Y) < previous - .01f || r.Width < 24 || r.Height < 44)
                    throw new Exception("Button overlap or clipping: " + tool);
                previous = b.Flat ? r.X + r.Width : r.Y + r.Height;
            }
            layouts++;
        }
        Check(layouts == 252, "252 full, compact and horizontal layouts on both edges");
    }

    private static void Text()
    {
        var empty = new TextBalance("");
        Check(empty.Left == 280 && empty.BytesLeft == 5000 && empty.Number == "" && empty.Diameter == 22, "bootstrap policy");
        foreach (string sample in new[] { "é", "e\u0301", "🇪🇸", "👩🏿‍💻", "👩‍👩‍👧‍👦", "1️⃣", "\r\n" })
            Check(new TextBalance(sample).CharactersLeft == 279, "one grapheme in " + System.Text.Encoding.UTF8.GetByteCount(sample) + " bytes");
        Check(new TextBalance("🇪🇸🇯🇵👨‍👧a").CharactersLeft == 276, "consecutive flags and family");
        const string split = "🇪🇸🇯🇵👩🏿‍💻👩‍👩‍👧‍👦";
        int[] legacy = Enumerable.Range(0, split.Length).Where(i => !char.IsLowSurrogate(split[i])).ToArray();
        Check(TextBalance.CountLegacy(split, legacy) == 4, "legacy split flag, modifier and ZWJ boundaries");
        // A modern runtime normally bypasses CountLegacy. Supply the individual
        // UTF-16 boundaries an older StringInfo reports for these BMP characters.
        string[] hangul = { "ᄒ", "ᅡ", "ᆫ", "가", "각", "x" }; // L, V, T, LV, LVT, other
        string[] joins = { "110110", "011000", "001000", "011000", "001000", "000000" };
        for (int i = 0; i < hangul.Length; i++)
            for (int j = 0; j < hangul.Length; j++)
                Check(TextBalance.CountLegacy(hangul[i] + hangul[j], new[] { 0, 1 }) == (joins[i][j] == '1' ? 1 : 2),
                    "legacy Hangul boundary " + i + "/" + j);
        Check(TextBalance.CountLegacy("\uA960\uD7B0\uD7CB", new[] { 0, 1, 2 }) == 1, "extended jamo");
        Check(TextBalance.CountLegacy("ᄒ\u0301ᅡ", new[] { 0, 2 }) == 2, "combining mark separates jamo");
        Check(TextBalance.CountLegacy("ㅎㅏㄴ", new[] { 0, 1, 2 }) == 3, "compatibility letters remain separate");
        string atLimit = new string('a', 279) + "한";
        Check(TextBalance.CountLegacy(atLimit, Enumerable.Range(0, atLimit.Length).ToArray()) == 280,
            "legacy decomposed Hangul at character limit");
        var exact = new TextBalance(atLimit);
        Check(exact.Number == "0" && !exact.Over && !exact.ShowBytes, "Hangul fills the final character");
        var extra = new TextBalance(atLimit + "한");
        Check(extra.Number == "-1" && extra.Over, "next Hangul syllable exceeds the limit");
        var near = new TextBalance(new string('a', 260));
        Check(near.Number == "20" && near.Diameter == 28, "near threshold");
        Check(TextPolicy.TryParse("6/8", out var negotiated), "valid channel policy");
        Check(new TextBalance("🍎🍎", negotiated).Number == "0 B" && new TextBalance("🍎🍎", negotiated).Limit == 8,
            "negotiated byte limit at exact capacity");
        Check(new TextBalance("🍎🍎a", negotiated).Over && new TextBalance("🍎🍎a", negotiated).Number == "-1 B",
            "negotiated byte overrun");
        Check(new TextBalance("🍎🍎abcde", negotiated).Number == "-1", "negative character balance wins");
        Check(!TextPolicy.TryParse("0/2", out _) && !TextPolicy.TryParse("1/2/3", out _) &&
            !TextPolicy.TryParse("-4/3", out _) && !TextPolicy.TryParse(null, out _) &&
            !TextPolicy.TryParse("1/2147483648", out _), "reject malformed channel policy");
        var cluster = "á👋👨‍👩‍👧‍👦🇪🇸👍🏼";
        Check(TextBalance.Boundaries(cluster).SequenceEqual(new[] {0, 1, 3, 14, 18}), "grapheme boundaries for native emoji");
        int[] oldStarts = Enumerable.Range(0, cluster.Length).Where(i => !char.IsLowSurrogate(cluster[i])).ToArray();
        Check(TextBalance.CountLegacy(cluster, oldStarts, oldStarts) == 5 && oldStarts.Take(5).SequenceEqual(new[] {0, 1, 3, 14, 18}),
            "legacy Unity grapheme boundaries for native emoji");
        var full = new TextBalance(new string('a', 280));
        Check(full.Number == "0" && full.Diameter == 34 && !full.Over, "280 characters fit");
        var over = new TextBalance(new string('a', 281));
        Check(over.Number == "-1" && over.Over, "281 characters are over the limit");
        string one = "a" + new string('\u0301', 2499);
        var bytes = new TextBalance(one + "b");
        Check(bytes.Number == "0 B" && !bytes.Over && bytes.CharactersLeft == 278, "exactly 5000 UTF-8 bytes fit");
        var pasted = new Draft { Text = new string('a', 5000) + "👨‍👧" };
        Check(new TextBalance(pasted.Text).Over && pasted.Text.EndsWith("👨‍👧", StringComparison.Ordinal), "long paste keeps its last grapheme");
        var draft = new Draft { Text = one + "bc" };
        var large = new TextBalance(draft.Text);
        Check(large.Number == "-1 B" && large.Over && draft.Text == one + "bc", "byte overrun retains the original");
        Check(new TextBalance(one + new string('b', 280)).Number == "-1", "character count takes precedence when both limits are exceeded");
        foreach (int scale in new[] { 2, 3 })
        {
            var ring = Art.Ring(new TextBalance(new string('a', 275)), scale);
            Check(ring.Size == 28 * scale, "near-limit ring at " + scale + "x");
            Check(Pixel(ring, 14 * scale - 1, scale - 1) == 0xD97706FF, "round cap extends left of noon");
            Check(ring.Pixels.Where((_, index) => index % 4 == 3).Any(v => v > 0 && v < 255), "smooth stroke edge");
            Check(Pixel(ring, 14 * scale, 14 * scale) == 0, "ring leaves the number visible");
        }
        Check(Art.Ring(full).Size == 68 && Art.Ring(empty).Size == 44, "counter textures at double resolution");
    }

    private static void MeterCases()
    {
        var levels = new float[VoiceMeter.Capacity];
        int samples = 0;
        var pending = new Queue<int>();
        VoiceMeter.Result Drain(double elapsed) => VoiceMeter.Drain(() => pending.Count > 0 ? pending.Dequeue() : 0,
            levels, ref samples, elapsed);
        Check(Drain(9.99) == VoiceMeter.Result.Waiting && Drain(10) == VoiceMeter.Result.Failed,
            "only startup times out after ten seconds without a level");
        foreach (int value in new[] { 1, 880, 50, 550, 0, 1000 }) pending.Enqueue(value);
        Check(Drain(0) == VoiceMeter.Result.Recording && samples == 4 && levels[0] == .05f &&
            Math.Abs(levels[1] - .88f) < .001f && levels[2] == .05f && levels[3] == .55f,
            "one frame keeps the ordered peak and silence up to the first empty read");
        Check(Drain(.1) == VoiceMeter.Result.Recording && samples == 5 && levels[4] == 1 &&
            Drain(59.99) == VoiceMeter.Result.Recording && samples == 5 && Drain(60) == VoiceMeter.Result.Finished,
            "active empty polls add no samples and still enforce the recording limit");
        for (int i = 0; i < 65; i++) pending.Enqueue(100 + i);
        pending.Enqueue(-2);
        Check(Drain(1) == VoiceMeter.Result.Recording && samples == 69 && pending.Count == 2 &&
            Drain(2) == VoiceMeter.Result.Finished && samples == 70 && Math.Abs(levels[5] - .164f) < .001f,
            "a long frame drains at most 64 levels and preserves the tail before completion");
        pending.Enqueue(-1);
        Check(Drain(1) == VoiceMeter.Result.Failed && samples == 70, "native meter errors never become waveform bars");
    }

    private static void ThreadCases()
    {
        var root = new Item { type = "task", state = "done", id = "root", thread = "root" };
        var message = new Item { type = "task", state = "done", id = "b", kind = "message", thread = "root", answers = "c", text = "Rose" };
        var prompt = new Item { type = "entry", state = "question", id = "c", thread = "root", optionCount = "2", option0 = "Blue", option1 = "Rose" };
        var answer = new Item { type = "entry", state = "reply", id = "a", thread = "root", about = "b", text = "Selected Rose" };
        var summary = new Item { type = "reply", state = "done", id = "b", text = "Selected Rose" };
        var unrelated = new Item { type = "task", state = "done", id = "other" };
        var entries = new List<Item>();
        var lines = new List<Item>();
        foreach (var item in new[] { message, root, summary, answer, prompt, unrelated, prompt }) Conversation.Apply(entries, item);
        var heard = new HashSet<string>();
        Check(Conversation.News(entries, root.id, heard, out var latest) && latest == "c" &&
            heard.SetEquals(new[] { "end:root", "end:b", "message:b", "entry:a", "entry:c" }), "follow-up tick covers replies, entries and results");
        var savedNews = new HashSet<string>(heard);
        var replayNews = new List<Item>(entries) { new Item { type = "entry", state = "step", id = "d", thread = root.id } };
        Check(Conversation.News(replayNews, root.id, heard, out _) && heard.IsSubsetOf(savedNews), "steps do not reopen a resolved follow-up");
        replayNews.Add(new Item { type = "entry", state = "note", id = "0", thread = root.id });
        Check(Conversation.News(replayNews, root.id, heard, out _) && !heard.IsSubsetOf(savedNews), "an earlier unseen note reopens a follow-up");
        Check(!Conversation.News(entries, unrelated.id, heard, out _), "a result by itself is not a follow-up");
        Check(entries.Count == 6, "deduplicate replay by type and identity");
        Check(!Conversation.Open(entries, prompt), "a restored answer closes its question even when delivered first");
        Conversation.Lines(entries, "root", lines);
        Check(lines.SequenceEqual(new[] { root, prompt, message, answer }), "root, question, answer, reply with no duplicate summary");
        var rootReply = new Item { id = "d", type = "entry", state = "reply", about = "root", thread = "root" };
        var laterMessage = new Item { id = "z", type = "task", state = "done", answers = "c", thread = "root" };
        var replay = new List<Item> { laterMessage, rootReply, root, prompt };
        Conversation.Lines(replay, "root", lines);
        Check(lines.SequenceEqual(new[] { root, prompt, laterMessage, rootReply }), "an answer remains beside its question when the PC replies to the root");
        replay.Reverse();
        Conversation.Lines(replay, "root", lines);
        Check(lines.SequenceEqual(new[] { root, prompt, laterMessage, rootReply }), "order survives replay in reverse");
        Check(!Conversation.IsAnswer(answer, "root") && !Conversation.IsAnswer(summary, "root"), "follow-ups do not show root controls");
        Check(!Conversation.IsAnswer(rootReply, "root"), "empty reply is not a copy target");
        rootReply.text = "Done";
        Check(Conversation.IsAnswer(rootReply, "root") && !Conversation.IsAnswer(rootReply, "other"), "root reply controls use the current thread");
        Check(Conversation.IsAnswer(new Item { type = "reply", id = "root", state = "done", text = "Done" }, "root"), "summary fallback has root controls");
        Check(Conversation.TryBadge(new Item { state = "count", text = "132" }, out int count, out bool isAsking) &&
            count == 132 && !isAsking, "native badge count is independent of the local replay window");
        Check(Conversation.TryBadge(new Item { state = "asking", text = "4" }, out count, out isAsking) &&
            count == 4 && isAsking, "native question takes priority over count");
        Check(!Conversation.TryBadge(new Item { state = "other", text = "1" }, out _, out _) &&
            !Conversation.TryBadge(new Item { state = "count", text = "-1" }, out _, out _) &&
            !Conversation.TryBadge(new Item { state = "asking", text = "0" }, out _, out _), "invalid badges fall back to local history");
        var history = new List<Item> { root };
        for (int i = 0; i < 125; ++i)
            Conversation.Apply(history, new Item { type = "entry", state = "note", id = i.ToString("D3"), thread = root.id });
        Check(history.Count == 100 && history.Contains(root) && history[0].id == "124" && history[98].id == "026",
            "long thread keeps its root, reply target and newest notes");
        var recent = new Item { type = "entry", state = "question", id = "101", thread = root.id };
        var delayed = new Item { type = "entry", state = "question", id = "100", thread = root.id };
        Check(Conversation.ShowHeading(2, 0, 2) && !Conversation.ShowHeading(2, -1, 2) &&
            !Conversation.ShowHeading(2, 2, 2) && Conversation.ShowHeading(0, 0, 3),
            "filtered progress needs a heading after follow-ups only");
        var capture = new Item { id = "shot", type = "task", media = "image" };
        var childCapture = new Item { id = "detail", thread = "shot", type = "task", media = "image" };
        Check(Conversation.MatchesThumbnail(capture, "shot", null), "the inbox accepts its own image thumbnails");
        Check(!Conversation.MatchesThumbnail(childCapture, "detail", null) &&
            Conversation.MatchesThumbnail(childCapture, "detail", "shot") &&
            !Conversation.MatchesThumbnail(capture, "shot", "other") &&
            !Conversation.MatchesThumbnail(capture, "other", null), "only the requested thumbnail in the current thread is accepted");
        var questions = new List<Item> { delayed, root, recent };
        Check(Conversation.LatestQuestion(questions, root.id) == recent, "latest open question by ID despite delayed replay and newer root ID");
        Conversation.Apply(questions, new Item { type = "task", state = "done", id = "102", kind = "message", thread = root.id });
        Check(Conversation.LatestQuestion(questions, root.id) == null, "later user message without answers supersedes both questions");
        var transfer = new Item { id = "transfer", type = "task", state = "pending" };
        var inbox = new List<Item> { transfer };
        foreach (var activity in new[] { null, "", "unknown", "sending", "awaitingHost" })
        {
            transfer.deliveryActivity = activity;
            string expected = activity == "sending" ? "Sending" : activity == "awaitingHost" ? "Waiting for your computer" : null;
            Check(Conversation.InboxSection(inbox, transfer) == (expected == null ? 1 : 2) &&
                transfer.DeliveryText == expected, "only active transfers leave To send");
        }
        transfer.state = "done";
        Check(Conversation.InboxSection(inbox, transfer) == 3 && transfer.DeliveryText == null, "completed transfer wins over stale activity");
        var queued = new Item { id = "queued", type = "task", state = "pending" };
        var order = new List<Item> { root, queued, transfer };
        var groups = new Dictionary<string, int> { [root.id] = 0, [queued.id] = Conversation.InboxSection(order, queued), [transfer.id] = 3 };
        var navigable = new List<string>();
        Conversation.ThreadOrder(order, groups, navigable);
        Check(order.Count == 3 && navigable.Count == 2 && navigable[0] == root.id && navigable[1] == transfer.id,
            "to-send stays in the inbox but is skipped between follow-ups and replies");
        queued.deliveryActivity = "sending";
        groups[queued.id] = Conversation.InboxSection(order, queued);
        Conversation.ThreadOrder(order, groups, navigable);
        Check(navigable.Count == 3 && navigable.IndexOf(queued.id) == 1, "sending task joins navigation once");
        order.Clear();
        Conversation.ThreadOrder(order, groups, navigable);
        Check(navigable.Count == 0, "empty inbox clears all previous conversation IDs");
        var waiting = new List<Item> { root, prompt };
        Check(Conversation.Waiting(waiting, out bool asking) == 0 && !asking, "settled task has no badge");
        root.state = "received";
        Check(Conversation.Waiting(waiting, out asking) == 1 && asking, "question takes priority over count");
        var newer = new Item { id = "z", type = "task", thread = "root", kind = "message", state = "pending" };
        waiting.Add(newer);
        Check(Conversation.Waiting(waiting, out asking) == 1 && !asking, "later message supersedes unanswered prompt without double counting");
        root.state = "done";
        Check(Conversation.Waiting(waiting, out asking) == 1 && !asking, "a finished task waits on its pending message");
        newer.state = "done";
        Check(Conversation.Waiting(waiting, out asking) == 0 && !asking, "settled follow-up clears the mark");
        var highlight = new Item { matched = "0,2" };
        Check(highlight.Highlight(0) && !highlight.Highlight(1) && highlight.Highlight(2), "display multiple answer hints");
        highlight.selected = "1";
        Check(!highlight.Highlight(0) && highlight.Highlight(1) && !highlight.Highlight(2), "explicit answer overrides hints");
        Check(!highlight.Highlight(-1) && !highlight.Highlight(8) && !new Item().Highlight(0), "invalid or absent hints stay unmarked");
        Check(prompt.Option(1) == "Rose" && prompt.Options == 2, "zero-based choice");
        Check(root.Main && !message.Main && !answer.Main, "one inbox row for the conversation");
        var state = new Conversation { Selected = "c", Mask = 3 };
        Check(state.Choices(prompt) == "Blue, Rose", "multiple answers use displayed order");
        state.Edit("root", "draft");
        state.Edit("other", "other note");
        state.Begin("reply", "root");
        Check(!state.Finish("refresh", false) && state.Pending == "reply", "unrelated refresh cannot complete an action");
        Check(state.Finish("reply", false) && state.Body("root") == "draft", "preserve rejected reply draft");
        state.Begin("reply", "root");
        Check(state.Finish("reply", true) && state.Body("root") == "" && state.Body("other") == "other note", "clear only the submitted reply");
        Conversation.Apply(entries, new Item { type = "task", id = "b", state = "removed" });
        Check(!entries.Contains(message) && !entries.Contains(summary), "remove withdrawn message and summary");
        state.Begin("rewrite", "other");
        state.Clear(entries);
        Check(state.Body("other") == "" && state.Pending == null && state.Selected == null && entries.Count == 0, "channel reset drops history, drafts and pending actions");
        Conversation.Apply(entries, root);
        Conversation.Apply(entries, prompt);
        Check(Conversation.Open(entries, prompt), "an unanswered question on a new channel is available");
        Conversation.Apply(entries, new Item { type = "task", id = "root", state = "removed" });
        Check(entries.Count == 0, "a withdrawn root drops the whole thread");
    }

    private static void ReplyCases()
    {
        var local = new NativeClient();
        var container = new byte[] { 0, 0, 0, 12, 102, 116, 121, 112, 77, 52, 65, 32 };
        Check(!local.ReplyMedia("root", "note", "", container, 1), "reply media without a native client fails closed");
        var root = new Draft { Text = "unsent text" };
        var reply = new Draft { Text = "reply" };
        Check(root.Attach(container, 2) && reply.Attach(container, 1), "independent instruction and reply media");
        var original = root.Media;
        var audio = reply.Media;
        reply.Clear();
        Check(root.Text == "unsent text" && root.Media.SequenceEqual(container) && audio.All(v => v == 0),
            "discarding a reply erases its owned bytes and leaves the original intact");
        root.Clear();
        Check(original.All(v => v == 0) && !root.HasContent && !reply.HasContent, "channel cleanup clears both media drafts");
        var prompt = new Item { id = "prompt", optionCount = "3", option0 = "Blue", option1 = "Rose", option2 = "Green" };
        var state = new Conversation();
        var queued = new Item { id = "queued", text = "A" };
        state.BeginEdit(queued);
        Check(state.Body("edit-queued") == "A", "first edit starts with the original");
        foreach (string value in new[] { "B", "" })
        {
            state.Edit("edit-queued", value);
            state.Editing = null;
            state.BeginEdit(queued);
            Check(state.Body("edit-queued") == value, "reopening a task keeps even a cleared draft");
        }
        state.Discard(queued.Root, "edit-queued");
        state.BeginEdit(queued);
        Check(state.Body("edit-queued") == "A", "explicit discard restores the original");
        state.ForgetDrafts();
        prompt.multiple = "true";
        state.Toggle(prompt, 4);
        Check(state.Mask == 0, "ignore a nonexistent option");
        state.Toggle(prompt, 2);
        Check(Conversation.Step(-1, 1, 3, false) == 0 && Conversation.Step(-1, -1, 3, false) == 4, "tab into the first or last control");
        Check(Conversation.Step(2, 1, 3, false) == 3 && Conversation.Step(3, 1, 3, false) == 4, "tab through answer and Send");
        Check(Conversation.Step(2, 1, 3, true) == 4 && Conversation.Step(4, -1, 3, true) == 2, "tab skips hidden text input");
        Check(Conversation.Step(4, 1, 3, true) == 0 && Conversation.Step(0, -1, 3, true) == 4, "tab stays in the question");
        Check(state.Choices(prompt) == "Green", "select third option");
        state.Toggle(prompt, 0);
        Check(state.Choices(prompt) == "Blue, Green", "send multiple choices in display order");
        state.Edit("prompt", "words");
        state.Begin("reply", "prompt");
        state.Finish("reply", false);
        Check(state.Choices(prompt) == "Blue, Green" && state.Body("prompt") == "words", "rejection keeps options and text");
        state.Begin("reply", "prompt");
        state.Finish("reply", true);
        Check(state.Choices(prompt) == "" && state.Body("prompt") == "", "accepted reply clears options and text");
        var rows = new List<Item>();
        var cancelled = new Item { id = "stop", type = "task", kind = "cancellation", refersTo = "original", state = "done" };
        var received = new Item { id = "original", type = "task", state = "received" };
        Conversation.Apply(rows, received);
        Conversation.Apply(rows, cancelled);
        Check(rows.Count == 2 && !cancelled.Main && received.state == "received", "a cancellation receipt does not complete the original");
        var stopped = new Item { id = "original", type = "task", state = "cancelled" };
        Conversation.Apply(rows, stopped);
        Check(Conversation.CanResume(stopped) && !Conversation.CanResume(cancelled) &&
            Conversation.InboxSection(rows, stopped) == 3, "only the cancelled original can resume");
        var resumePrompt = new Item { type = "entry", id = "question", state = "question", thread = stopped.id, about = stopped.id };
        Check(!Conversation.Open(rows, resumePrompt), "a cancelled turn no longer waits for an answer");
        var continuation = new Item { id = "later", type = "task", thread = stopped.id, kind = "message", state = "pending" };
        Conversation.Apply(rows, continuation);
        Check(continuation.Root == stopped.id && Conversation.InboxSection(rows, stopped) == 2,
            "a continuation returns the cancelled conversation to work");
        Check(!Conversation.Open(rows, resumePrompt), "a prompt about the old task stays closed after resuming");
        resumePrompt.about = continuation.id;
        Check(Conversation.Open(rows, resumePrompt), "a new prompt about the continuation is answerable");
        continuation.id = "20261230T100015Z-ffff";
        resumePrompt.id = "20261230T100015Z-0001";
        resumePrompt.about = continuation.id;
        Check(Conversation.Open(rows, resumePrompt), "an explicit message link beats the random suffix within a second");
        continuation.state = "done";
        Check(!Conversation.Open(rows, resumePrompt), "finishing the continuation closes its prompt");
        Check(!Conversation.CanResume(new Item { id = "bad", type = "task", state = "failed" }), "ordinary failures cannot resume");
        var old = new Item { id = "old", type = "task", state = "failed" };
        var retry = new Item { id = "new", type = "task", state = "done" };
        Conversation.Apply(rows, old);
        Conversation.Apply(rows, retry);
        Check(rows.Contains(old) && rows.Contains(retry) && old.state == "failed", "a retry is a distinct instruction");
    }

    private static void VoiceDraftCases()
    {
        var state = new Conversation();
        var note = new Draft { Text = "Here" };
        var media = new byte[] { 0, 0, 0, 12, 102, 116, 121, 112, 77, 52, 65, 32 };
        Check(note.Attach(media, 1), "record an independent reply note");
        state.KeepVoice("A", "A", note);
        state.Edit("A", note.Text);
        var original = state.Voice("A", "A");
        note.Clear();
        Check(original.SequenceEqual(media) && state.Body("A") == "Here", "parking a note survives clearing its editor");
        Check(state.Voice("B", "A") == null && state.Voice("B", "B") == null && state.Voice("A", "Q") == null,
            "a different thread or question never borrows the note");
        note.Attach(media, 1);
        state.KeepVoice("B", "B", note);
        var other = state.Voice("B", "B");
        state.Begin("reply", "A", "A");
        Check(!state.Finish("retry", true) && state.Finish("reply", false) && original.SequenceEqual(media),
            "an unrelated receipt and a failed send leave the note available");
        state.Begin("reply", "A", "A");
        Check(state.Finish("reply", true) && original.All(b => b == 0) && state.Voice("A", "A") == null &&
            state.Body("A") == "" && other.SequenceEqual(media), "an accepted reply clears its own note and text only");
        state.Discard("B", "B");
        Check(other.All(b => b == 0) && state.Voice("B", "B") == null, "discard wipes the parked note");

        state.Edit("A", "Reply A");
        state.KeepVoice("A", "A", note);
        state.Edit("B", "Keep B");
        state.KeepVoice("B", "B", note);
        var discarded = state.Voice("A", "A");
        state.Discard("A", "A");
        Check(state.Body("A") == "" && state.Voice("A", "A") == null && discarded.All(b => b == 0) &&
            state.Body("B") == "Keep B" && state.Voice("B", "B").SequenceEqual(media) && state.Pending == null,
            "discarding a conversation clears its words and note only, without sending");
        state.Discard("B", "B");

        var entries = new List<Item> { new Item { id = "A", type = "task", state = "received" } };
        state.KeepVoice("A", "A", note);
        state.PruneVoices(entries);
        var removed = state.Voice("A", "A");
        Conversation.Apply(entries, new Item { id = "A", type = "task", state = "removed" });
        state.PruneVoices(entries);
        Check(removed.All(b => b == 0) && state.Voice("A", "A") == null, "a removed thread leaves no stored audio");
        state.KeepVoice("A", "Q", note);
        state.Edit("Q", "Here");
        var unlinked = state.Voice("A", "Q");
        state.ForgetDrafts();
        Check(unlinked.All(b => b == 0) && state.Voice("A", "Q") == null && state.Body("Q") == "",
            "unlinking removes text and wipes voice replies");
        state.KeepVoice("A", "A", note);
        var replaced = state.Voice("A", "A");
        state.KeepVoice("A", "A", note);
        Check(replaced.All(b => b == 0) && note.Media.SequenceEqual(media), "restoring then parking replaces only the stored copy");
        var old = state.Voice("A", "A");
        state.Clear(entries);
        Check(old.All(b => b == 0) && state.Voice("A", "A") == null, "a new channel starts without earlier notes");
    }

    private static void Main()
    {
        var press = new RowPress();
        press.Begin("A", 0, 4, 4);
        press.Move("A", .39, 4, 4, true);
        Check(press.Expanded == null && press.End("A"), "Short tap opens the task");
        press.Begin("A", 0, 4, 4);
        press.Move("A", .4, 4, 4, true);
        Check(press.Expanded == "A" && !press.End("A"), "Hold shows actions without opening the task");
        press.Toggle("B");
        Check(press.Expanded == "B", "Secondary click switches the inline actions");
        press.Clear();
        press.Begin("A", 0, 0, 0);
        press.Move("A", .5, 0, 16, true);
        Check(!press.End("A") && press.Expanded == null, "Scrolling does not trigger actions");
        press.Begin("A", 0, 0, 0);
        Check(!press.End("B"), "A moved row cannot open its replacement");
        var pngHeader = new byte[] { 137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
            0, 0, 15, 0, 0, 0, 8, 112, 8, 6, 0, 0, 0, 0, 0, 0, 0 };
        Check(NativeClient.MatchesPreview("1", 1) && NativeClient.MatchesPreview("", 1), "current and legacy preview accepted");
        Check(!NativeClient.MatchesPreview("1", 2) && !NativeClient.MatchesPreview("0", 0) &&
            !NativeClient.MatchesPreview("invalid", 2), "old and malformed preview tags cannot affect another draft");
        Check(NativeClient.Metadata(null) == "{}" && NativeClient.Metadata(new Dictionary<string, string>()) == "{}", "empty metadata resets screen");
        Check(NativeClient.Metadata(new Dictionary<string, string> { ["a\"b"] = "Café 👋\n\\\0" }) ==
            "{\"a\\\"b\":\"Café 👋\\u000a\\\\\\u0000\"}", "metadata quotes and controls escaped");
        string Meta(string v) => NativeClient.Metadata(new Dictionary<string, string> { ["k"] = v });
        Check(Meta(new string('a', 65528)) != null && Meta(new string('é', 32765)) == null, "metadata cap includes UTF8 and braces");
        Check(Meta(null) == null && Meta("\ud800") == null, "metadata rejects missing or invalid values");
        Check(NativeClient.ValidImageHeader(pngHeader), "4K PNG fits the preview budget");
        Check(!NativeClient.ValidImageHeader(null) && !NativeClient.ValidImageHeader(pngHeader[..32]), "missing and short PNG rejected");
        pngHeader[18] = pngHeader[22] = 31;
        Check(!NativeClient.ValidImageHeader(pngHeader), "oversize decoded image rejected");
        pngHeader[18] = 0;
        Check(!NativeClient.ValidImageHeader(pngHeader), "zero width rejected");
        pngHeader[18] = 1;
        pngHeader[12] = 0;
        Check(!NativeClient.ValidImageHeader(pngHeader), "missing IHDR rejected");
        Check(new Item { media = "image" }.AttachmentKind == 0 && new Item { media = "audio" }.AttachmentKind == 1 &&
            new Item { media = "video" }.AttachmentKind == 2 && new Item().AttachmentKind == -1, "viewer media mapping");
        Check(NativeClient.ValidAlias("") && NativeClient.ValidAlias(new string('a', 47) + "🙂"), "device alias allows deletion and 48 Unicode scalars");
        Check(!NativeClient.ValidAlias(new string('a', 48) + "🙂") && NativeClient.ValidAlias(new string('a', 47) + "e\u0301"), "device alias counts after normalization");
        Check(!NativeClient.ValidAlias("a\nb") && !NativeClient.ValidAlias("a\0") && !NativeClient.ValidAlias("a\u2028b"), "device alias rejects controls");
        MeterCases();
        ThreadCases();
        ReplyCases();
        VoiceDraftCases();
        var webm = new byte[] { 0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 1, 0x42, 0xf7, 0x81 };
        var webDraft = new Draft();
        Check(!webDraft.Attach(new byte[] { 0x1a, 0x45, 0xdf, 0xa3 }, 1), "reject a truncated WebM prefix");
        var wrongMagic = (byte[])webm.Clone();
        wrongMagic[3] = 0;
        Check(!webDraft.Attach(wrongMagic, 2), "reject partial EBML signature");
#if UNITY_WEBGL && !UNITY_EDITOR
        Check(webDraft.Attach(webm, 2) && webDraft.Attach(webm, 1), "WebGL movie with independent WebM narration");
        webm[0] = 0;
        Check(webDraft.Media[0] == 0x1a && webDraft.Narration[0] == 0x1a, "own both WebM buffers");
        Check(new Draft().Attach(webDraft.Narration, 1), "independent WebGL voice note");
#else
        Check(!webDraft.Attach(webm, 1) && !webDraft.Attach(webm, 2), "native draft requires MP4");
#endif
        var recording = new Draft { Text = "test" };
        var bytes = new byte[] { 0, 0, 0, 12, 102, 116, 121, 112, 77, 52, 65, 32 };
        Check(!recording.Attach(bytes, 3) && !recording.Attach(new byte[24], 1), "reject unknown media or missing container signature");
        Check(recording.Attach(bytes, 1) && recording.Mode == Draft.View.Writing, "attach completed voice container");
        Check(!recording.BeginCapture() && !recording.Attach(bytes, 2), "preserve recording when capture is requested");
        var ownedMedia = recording.Media;
        recording.RemoveMedia();
        Check(recording.Text == "test" && bytes[4] == 102 && ownedMedia.All(x => x == 0), "release only the owned media copy");
        Check(recording.Attach(bytes, 2) && recording.MediaKind == 2, "attach completed movie container");
        Check(recording.Attach(bytes, 1) && recording.MediaKind == 2 && recording.Narration != null, "voice accompanies movie");
        var track = recording.Narration;
        Check(!recording.Attach(bytes, 1), "second narration never replaces first");
        recording.Clear();
        Check(recording.Narration == null && track.All(x => x == 0), "release owned narration");
        Check(!recording.HasContent && recording.Media == null, "discard clears movie and note");
        Check(recording.BeginCapture() && !recording.Attach(bytes, 2), "capture excludes another attachment");
        recording.FinishCapture(true, false);
        Check(!recording.Attach(bytes, 2) && recording.Attach(bytes, 1) && recording.HasFrame && recording.Media == null &&
            recording.Narration != null, "capture accepts one narration and no movie");
        Check(!PairCode.Allowed("blocked") && !PairCode.Allowed("pairing") && !PairCode.Allowed("paired") &&
            !PairCode.Allowed("unavailable") && !PairCode.Allowed(null), "closed pairing gate during blocking and transitions");
        Check(PairCode.Allowed("unpaired") && PairCode.Allowed("revoked"), "pair only after explicit unpaired or revoked");
        Check(PairCode.Parse(" ０００ • ١٢٣ ") == "000123", "decimal code normalization");
        Check(PairCode.Parse("01-23-45") == null, "reject comparison groups");
        Check(PairCode.Parse("12345678") == null, "never truncate a comparison");
        Check(PairCode.Parse("123456x") == null && PairCode.Parse("123456-") == null, "reject suffix");
        Check(PairCode.Parse(new string(' ', 60) + "123456") == null, "bounded paste");
        var info = new ConnectionInfo();
        info.Identify("channel", "EXAMPLE-001");
        info.Identify("device", "TEST-DEVICE");
        Check(info.HasIdentifiers && info.ChannelPrefix == "EXAMPLE-" && info.Device == "TEST-DEVICE", "identifier presentation");
        Check(info.CopyValue("channel") == "EXAMPLE-001" && info.CopyValue("device") == "TEST-DEVICE" &&
            info.CopyValue("other") == "", "copy uses full identifier, never the displayed prefix");
        info.SetEcho("available");
        Check(!info.Testing && info.Echo == "available", "ready for manual echo request");
        foreach (var phase in new[] {"checking", "queued", "received"})
        {
            info.SetEcho(phase);
            Check(info.Testing && info.EchoResult == "", "echo pending " + phase);
        }
        info.SetEcho("confirmed", "2026-03-08T12:00:00Z");
        info.SetEcho("available");
        Check(!info.Testing && info.EchoResult.StartsWith("Confirmed · "), "echo confirmation persists through ready");
        info.SetEcho("timeout");
        Check(info.EchoResult == "No reply" && !info.Testing, "echo timeout");
        info.SetEcho("unavailable");
        Check(info.EchoResult == "", "clear confirmation when unavailable");
        info.Identify("unknown", "invalid");
        info.Identify("channel", "bad\nline");
        Check(info.ChannelPrefix == "" && info.Device == "TEST-DEVICE", "reject invalid and unsupported identifiers");
        info.ForgetIdentifiers();
        Check(!info.HasIdentifiers && info.Device.Length == 0, "forget both identifiers on leaving channel");
        const string end = "2026-03-08T12:00:00Z";
        var now = DateTimeOffset.Parse(end, CultureInfo.InvariantCulture).AddDays(-7);
        Check(ConnectionInfo.Blocked("") == "Blocked" && ConnectionInfo.Blocked(null) == "Blocked" &&
            ConnectionInfo.Blocked("invalid") == "Blocked", "indefinite suspension has no date");
        Check(ConnectionInfo.Blocked(end).StartsWith("Blocked until ") &&
            ConnectionInfo.Blocked(end).EndsWith(now.AddDays(7).ToLocalTime().ToString("t")), "temporary suspension shows local time");
        info.Compatibility("outdated");
        info.Compatibility("checking");
        Check(info.Outdated, "an unknown status cannot dismiss update required");
        info.Compatibility("supported");
        Check(!info.Outdated, "clear update required on compatibility confirmation");
        info.SetSignal(end);
        Check(info.SignalAge(now.AddDays(7)) == "now" && info.SignalAge(now.AddDays(7).AddSeconds(59)) == "59 seconds ago" &&
            info.SignalAge(now.AddDays(7).AddMinutes(1)) == "1 minute ago" && info.SignalAge(now.AddDays(7).AddHours(2)) == "2 hours ago" &&
            info.SignalAge(now.AddDays(8)) == "yesterday", "last signed signal in largest unit");
        info.SetSignal("");
        Check(info.SignalAge(now) == "", "missing signal is never invented");
        var delivery = new Item { notice = "limit", offersUpgrade = "true", retryAt = end };
        foreach (var cap in new[] { "day", "month", "recordings", "files", "weekly_media", "weekly_text",
            "service_media", "service_tasks", "space", "unspecified" })
        {
            delivery.cap = cap;
            Check(delivery.Delivery.Contains(now.AddDays(7).ToLocalTime().ToString("t")) &&
                delivery.Upgrade == new[] { "month", "recordings", "weekly_media", "weekly_text" }.Contains(cap),
                "local retry time and upgrade gate " + cap);
        }
        delivery.cap = "weekly_text"; delivery.offersUpgrade = "false";
        Check(!delivery.Upgrade, "native policy can suppress upgrade");
        foreach (string state in new[] { "waiting", "expired", "retrying" })
        {
            delivery.notice = state;
            Check(delivery.Delivery.Length > 0 && !delivery.Upgrade, "delivery status " + state);
        }
        info.SetLight("checking", end, "");
        Check(info.LastCheck(now.AddDays(7)) == now.AddDays(7).ToLocalTime().ToString("t") &&
            info.LastCheck(now).Length > info.LastCheck(now.AddDays(7)).Length, "connection time includes day only when necessary");
        info.Messages = info.Media = new ConnectionInfo.Balance(end, "80/100");
        Check(info.Percent(now, out bool low) == "20%" && low, "low quota includes 20 percent");
        info.Messages = info.Media = new ConnectionInfo.Balance(end, "79/100");
        Check(info.Percent(now, out low) == "21%" && !low, "clear low quota at 21 percent");
        info.Media = default;
        info.Messages = new ConnectionInfo.Balance(end, "1/700");
        Check(info.Percent(now) == null, "never present partial usage");
        info.Media = new ConnectionInfo.Balance(end, "0/350");
        Check(info.Percent(now) == "99%", "combine both weekly allowances by limit");
        Check(info.Percent(now.AddDays(7)) == null && info.Percent(now.AddSeconds(-1)) == null, "expire at reset");
        info.Messages = new ConnectionInfo.Balance(end, "699/700");
        info.Media = new ConnectionInfo.Balance(end, "351/350");
        Check(info.Percent(now) == "<1%", "do not subtract excess media from text");
        info.Messages = new ConnectionInfo.Balance(end, "700/700");
        Check(info.Percent(now) == "0%", "both allowances exhausted");
        info.Media = new ConnectionInfo.Balance(end, "0/0");
        Check(info.Percent(now) == null, "reject a zero denominator");
        info.Media = info.Messages = new ConnectionInfo.Balance(end, "0/2147483647");
        Check(info.Percent(now) == "100%", "wide arithmetic on relay limits");
        info.SetLight("orange", end, "");
        Check(info.Cloud && !info.Computer && !info.Agent, "offline computer");
        info.SetLight("echo", end, "");
        Check(info.Computer && !info.Agent && info.AgentStatus == "Echo · no AI", "Echo is not an available agent");
        info.SetLight("green", end, "Editor");
        Check(info.Agent && info.AgentStatus == "Editor", "verified agent name");
        Check(info.ShowLight(true, "resting") && !info.Animate(true, "resting") &&
            info.Animate(true, "live"), "a resting light keeps its verified path but stops moving");
        Check(!info.ShowLight(false, "resting") && !info.ShowLight(true, "checking"), "do not leak an unverified path");
        info.SetLight("orange", "", "");
        Check(info.ShowLight(true, "resting") && info.Cloud && !info.Computer && info.LastCheck(now) == "",
            "an offline computer remains offline without inventing a time");
        info.SetLight("green", end, "Editor");
        info.ForgetIdentifiers();
        Check(!info.ShowLight(true, "resting") && !info.Agent && info.LastCheck(now) == "" && info.AgentName == "",
            "forgetting the pairing also drops the previous light and date");
        info.SetLight("checking", "", "");
        Check(!info.Cloud && !info.Computer && !info.Agent, "no live claims while checking");
        var code = new PairCode();
        code.Edit("123456", 2);
        Check(code.Take(2.99) == null, "wait for extra digits");
        code.Edit("1234567", 2.99);
        Check(code.Take(10) == null, "seventh digit cancels scheduled pair");
        code.Edit("012-345", 11);
        Check(code.Take(12) == "012345" && code.Take(13) == null, "submit at most once");
        code.Edit("123456", 15);
        code.Clear();
        Check(code.Take(18) == null && code.Text == "", "dismiss removes pending code");
        Artwork();
        Geometry();
        InputCases.Run(Check);
        Text();
        var rotating = new Draft { Text = "Keep this", DrawingPath = "saved.wink" };
        rotating.BeginCapture();
        rotating.FinishCapture(true, true);
        rotating.Add(.2f, .3f, true);
        rotating.ObserveOrientation(true);
        rotating.ObserveOrientation(null);
        rotating.ObserveOrientation(true);
        Check(rotating.Lines.Count == 1, "initial, unknown and same-axis orientations keep ink");
        rotating.ObserveOrientation(false);
        Check(rotating.Lines.Count == 0 && !rotating.Add(.3f, .4f, false) && rotating.HasFrame &&
            rotating.Mode == Draft.View.Drawing && rotating.Text == "Keep this" && rotating.DrawingPath == "saved.wink",
            "rotation erases active strokes only and ends the current drag");
        rotating.Add(.2f, .3f, true);
        rotating.Review();
        rotating.ObserveOrientation(true);
        Check(rotating.Annotated && rotating.Lines.Count == 1 && rotating.HasFrame,
            "a reviewed drawing survives rotation");
        var live = new Draft();
        live.Draw();
        Check(live.Mode == Draft.View.Drawing && !live.HasFrame && !live.NeedsPicture, "pencil opens without taking a frame");
        live.Add(.4f, .6f, true);
        live.Back();
        Check(live.NeedsPicture && live.BeginCapture(), "Chat captures ink after leaving the pencil");
        live.FinishCapture(false, false);
        Check(live.NeedsPicture && live.Lines.Count == 1, "failed capture keeps the drawing without opening text");
        live.BeginCapture();
        live.FinishCapture(true, false);
        live.Write();
        live.Text = "discard";
        live.ReturnToInk();
        Check(live.Text == "" && live.NeedsPicture && live.Mode == Draft.View.Drawing, "close drops the card and restores the active pencil");
        live.Erase();
        Check(!live.NeedsPicture && !live.HasContent, "erase returns to ordinary chat");
        var draft = new Draft();
        Check(draft.Mode == Draft.View.Folded && !draft.HasContent, "empty and folded at launch");
        draft.Toggle();
        Check(draft.Mode == Draft.View.Actions, "open on tap");
        draft.Write();
        draft.Text = "Keep this locally";
        draft.Back();
        Check(draft.BeginCapture() && !draft.BeginCapture(), "only one frame request in flight");
        draft.Toggle();
        Check(draft.Mode == Draft.View.Capturing, "remain hidden while capturing");
        draft.FinishCapture(false, true);
        Check(!draft.HasFrame && draft.Mode == Draft.View.Actions && draft.Text.Length > 0, "capture failure preserves the note");
        Check(draft.BeginCapture(), "retry capture");
        draft.FinishCapture(true, true);
        Check(draft.HasFrame && draft.Mode == Draft.View.Drawing, "capture and draw");
        Check(!draft.Add(-1, .5f, true) && !draft.Add(float.NaN, 0, true) && !draft.Add(1, 0, false), "reject invalid points and orphan drags");
        Check(draft.Add(0, 0, true) && draft.Add(.5f, .75f, false), "start and extend a stroke");
        draft.End();
        Check(draft.Add(1, 1, true) && draft.Lines.Count == 2, "independent strokes");
        Check(draft.Lines[0][1].Y == .75f, "ink uses frame coordinates");
        draft.Toggle();
        Check(draft.Mode == Draft.View.Folded && !draft.Add(0, 0, true), "folded overlay cannot draw");
        Check(!draft.BeginCapture() && draft.Mode == Draft.View.Preview && draft.Lines.Count == 2, "reopen without replacing the frame");
        draft.Draw();
        for (int i = 3; i < Draft.Limit; i++) if (!draft.Add(.5f, .5f, i == 3)) throw new Exception("early limit");
        Check(!draft.Add(0, 0, true), "ink is bounded");
        draft.Erase();
        Check(draft.Lines.Count == 0 && draft.HasFrame && draft.Text.Length > 0, "erase clears only strokes");
        Check(draft.Add(.5f, .5f, true), "erase releases capacity");
        draft.Clear();
        draft.FinishCapture(true, true);
        Check(!draft.HasContent && draft.Lines.Count == 0 && draft.Mode == Draft.View.Folded, "discard clears all and ignores a late completion");
    }
}
