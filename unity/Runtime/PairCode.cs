#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System.Globalization;
using System.Text;

namespace TryWink
{
    internal sealed class PairCode
    {
        internal static bool Allowed(string status) => status == "unpaired" || status == "revoked";
        internal string Text { get; private set; } = "";
        private string pending;
        private double deadline;

        // Like iOS, allow a paste in two groups of three. Never send the first
        // six digits of the longer comparison number, even after an invalid edit.
        internal static string Parse(string value)
        {
            if (value.Length > 64 || Encoding.UTF8.GetByteCount(value) > 64) return null;
            value = value.Trim();
            var digits = new StringBuilder(6);
            for (int i = 0; i < value.Length; ++i)
            {
                if (char.IsWhiteSpace(value[i]) || value[i] == '-' || value[i] == '•')
                {
                    if (digits.Length != 3) return null;
                    continue;
                }
                int digit = CharUnicodeInfo.GetDecimalDigitValue(value, i);
                if (digit < 0 || digits.Length == 6) return null;
                digits.Append((char)('0' + digit));
                if (char.IsSurrogatePair(value, i)) ++i;
            }
            return digits.Length == 6 ? digits.ToString() : null;
        }

        internal void Edit(string value, double now)
        {
            Text = value.Length <= 64 ? value : "";
            pending = Parse(value);
            deadline = now + 1;
        }

        internal void Clear() => Edit("", 0);

        internal string Take(double now)
        {
            if (pending == null || now < deadline) return null;
            string result = pending;
            Clear();
            return result;
        }
    }
}
#endif
