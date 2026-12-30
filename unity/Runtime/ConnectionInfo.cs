#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;
using System.Globalization;

namespace TryWink
{
    internal sealed class ConnectionInfo
    {
        internal readonly struct Balance
        {
            internal readonly int Remaining, Limit;
            internal readonly DateTimeOffset End;
            internal Balance(string date, string value)
            {
                Remaining = Limit = 0;
                End = default;
                string[] parts = value?.Split('/');
                if (parts == null || parts.Length != 2 || !Time(date, out var end) ||
                    !int.TryParse(parts[0], NumberStyles.None, CultureInfo.InvariantCulture, out int used) ||
                    !int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out int limit) || limit < 1) return;
                Remaining = Math.Max(0, limit - used);
                Limit = limit;
                End = end;
            }
        }

        internal Balance Messages, Media;
        internal string Echo { get; private set; } = "unavailable";
        internal bool Testing => Echo == "checking" || Echo == "queued" || Echo == "received";
        internal string EchoResult { get; private set; } = "";
        internal void SetEcho(string state, string time = "")
        {
            Echo = state;
            switch (state)
            {
                case "available": break;
                case "confirmed":
                    EchoResult = Time(time, out var end) ? "Confirmed · " + end.ToLocalTime().ToString("T") : "Confirmed";
                    break;
                case "failed": EchoResult = "Test failed"; break;
                case "timeout": EchoResult = "No reply"; break;
                default: EchoResult = ""; break;
            }
        }
        internal string CopyValue(string kind) => kind == "channel" ? Channel : kind == "device" ? Device : "";

        internal string Channel { get; private set; } = "";
        internal string Device { get; private set; } = "";
        internal bool HasIdentifiers => Channel.Length > 0 || Device.Length > 0;
        internal string ChannelPrefix => Channel.Substring(0, Math.Min(8, Channel.Length));

        internal void Identify(string kind, string value)
        {
            if (string.IsNullOrEmpty(value) || value.Length > 128) value = "";
            foreach (char c in value) if (c < 33 || c > 126) { value = ""; break; }
            if (kind == "device") Device = value;
            if (kind == "channel") Channel = value;
        }

        internal void ForgetIdentifiers()
        {
            Channel = Device = Notice = "";
            SetLight("checking", "", "");
        }
        internal string Notice { get; private set; } = "";
        internal void InboxNotice(string state, string time, string text)
        {
            string stamp = "";
            if (Time(time, out var end))
            {
                var date = end.ToLocalTime();
                stamp = (date.Date == DateTimeOffset.Now.Date ? "" : date.ToString("MMM d") + " ") + date.ToString("t");
            }
            switch (state)
            {
                case "clear": Notice = ""; break;
                case "notPaired": Notice = "Not paired"; break;
                case "pending": Notice = "Pending"; break;
                case "revoked": Notice = "Revoked"; break;
                case "differentRelay": Notice = "Different Wink Cloud"; break;
                case "unreachable": Notice = "Can’t reach Wink Cloud"; break;
                case "outdated": Notice = "Update the app to use Wink Cloud"; break;
                case "neverConnected": Notice = "Your computer has never connected"; break;
                case "computerOffline": Notice = stamp == "" ? "Computer offline" : "Computer offline since " + stamp; break;
                case "lastConnection": Notice = stamp == "" ? "Not updated" : "Last connection · " + stamp; break;
                case "checking": Notice = "Checking…"; break;
                case "waiting": Notice = "Waiting for agent status"; break;
                case "echo": Notice = "Echo only"; break;
                case "unattended": Notice = string.IsNullOrEmpty(text) ? "Your computer is connected, but the agent is not listening" : text; break;
                case "lastContact":
                    if (int.TryParse(text, out int mins) && mins >= 1) Notice = "No contact with your computer for " + mins + " min";
                    break;
            }
        }

        internal string AgentName = "";
        internal string Light = "checking";
        internal DateTimeOffset Checked, Signed;
        internal bool Outdated { get; private set; }
        internal void Compatibility(string state)
        {
            if (state == "supported") Outdated = false;
            if (state == "outdated") Outdated = true;
        }
        internal void SetSignal(string value) => Time(value, out Signed);
        internal string SignalAge(DateTimeOffset now)
        {
            if (Signed == default) return "";
            long elapsed = Math.Max(0, (long)(now - Signed).TotalSeconds);
            if (elapsed == 0) return "now";
            if (elapsed < 60) return elapsed + (elapsed == 1 ? " second ago" : " seconds ago");
            if (elapsed < 3600) return elapsed / 60 + (elapsed < 120 ? " minute ago" : " minutes ago");
            if (elapsed < 86400) return elapsed / 3600 + (elapsed < 7200 ? " hour ago" : " hours ago");
            return elapsed < 172800 ? "yesterday" : elapsed / 86400 + " days ago";
        }

        internal static string Blocked(string until)
        {
            if (string.IsNullOrEmpty(until) || !until.EndsWith("Z", StringComparison.Ordinal) ||
                !Time(until, out var end) || end.Year >= 9999) return "Blocked";
            var local = end.ToLocalTime();
            return "Blocked until " + local.ToString("MMM d, yyyy") + " " + local.ToString("t");
        }

        internal string LastCheck(DateTimeOffset now)
        {
            if (Checked == default) return "";
            var local = Checked.ToLocalTime();
            return (local.Date == now.ToLocalTime().Date ? "" : local.ToString("MMM d") + " ") + local.ToString("t");
        }

        private static bool Time(string value, out DateTimeOffset date) =>
            DateTimeOffset.TryParse(value, CultureInfo.InvariantCulture, DateTimeStyles.AdjustToUniversal, out date);

        internal void SetLight(string light, string date, string name)
        {
            Light = light;
            AgentName = name;
            Time(date, out Checked);
        }

        // The bridge supplies a light scoped to this pairing. Its colour may persist,
        // but only a live connection can animate the path.
        internal bool ShowLight(bool paired, string activity) => paired && !Outdated &&
            (activity == "live" || activity == "resting") && (Cloud || Light == "red");
        internal bool Animate(bool paired, string activity) => activity == "live" && ShowLight(paired, activity) && Cloud;
        internal bool Cloud => Computer || Light == "orange";
        internal bool Computer => Light == "green" || Light == "yellow" || Light == "waitingForStatus" || Light == "echo";
        internal bool Agent => Light == "green";
        internal string AgentStatus => Agent ? (string.IsNullOrEmpty(AgentName) ? "Available" : AgentName) :
            Light == "echo" ? "Echo · no AI" : Light == "yellow" ? "No agent" :
            Light == "waitingForStatus" ? "Checking…" : "Unknown";

        internal string Percent(DateTimeOffset now) => Percent(now, out _);

        internal string Percent(DateTimeOffset now, out bool low)
        {
            low = false;
            if (Messages.End != Media.End || Messages.Limit == 0 || Media.Limit == 0 ||
                Messages.End <= now || Messages.End - now > TimeSpan.FromDays(7)) return null;
            long left = (long)Messages.Remaining + Media.Remaining;
            long percent = left * 100 / ((long)Messages.Limit + Media.Limit);
            low = percent <= 20;
            return left > 0 && percent == 0 ? "<1%" : percent.ToString(CultureInfo.InvariantCulture) + "%";
        }
    }
}
#endif
