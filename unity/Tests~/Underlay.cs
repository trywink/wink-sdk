#if (UNITY_EDITOR || DEVELOPMENT_BUILD) && !WINK_TEST_IMGUI
using UnityEngine;

// Copy into a disposable scene to observe real IMGUI presses underneath Wink.
public sealed class Underlay : MonoBehaviour
{
    private int presses, clicks;

    private void OnGUI()
    {
        if (Event.current.type == EventType.MouseDown) presses++;
        if (GUI.Button(new Rect(0, 0, Screen.width, Screen.height), GUIContent.none, GUIStyle.none)) clicks++;
        GUI.Label(new Rect(12, 12, 280, 44), $"Host presses: {presses}   clicks: {clicks}");
    }
}
#endif
