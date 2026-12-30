#if UNITY_EDITOR || DEVELOPMENT_BUILD
using System;

namespace TryWink
{
    internal static class VoiceMeter
    {
        internal const int Capacity = 64;
        internal enum Result { Waiting, Recording, Finished, Failed }

        // The native recorder owns the 80 ms clock. Each frame consumes only new
        // samples, including peaks that arrived together during a long frame.
        internal static Result Drain(Func<int> next, float[] levels, ref int samples, double elapsed)
        {
            bool starting = samples == 0;
            for (int i = 0; i < Capacity; ++i)
            {
                int level = next();
                if (level == 0) break;
                if (level == -2) return Result.Finished;
                if (level < 1 || level > 1000) return Result.Failed;
                levels[samples++ % levels.Length] = Math.Max(.05f, level * .001f);
            }
            if (samples == 0) return elapsed < 10 ? Result.Waiting : Result.Failed;
            return !starting && elapsed >= 60 ? Result.Finished : Result.Recording;
        }
    }
}
#endif
