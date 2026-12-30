#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;

// Connect a development pause menu's button to ShowFrame.
public sealed class WinkPauseMenu : MonoBehaviour
{
    public void ShowFrame() => TryWink.Wink.Capture();
}
#endif
