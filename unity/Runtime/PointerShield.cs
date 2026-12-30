#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;

namespace TryWink
{
    // Called after the real controls. Only claim presses that started on otherwise inert Wink surfaces.
    internal sealed class PointerShield
    {
        private int owner, button;
        internal bool Holding => owner != 0;

        internal void Release()
        {
            if (owner != 0 && GUIUtility.hotControl == owner) GUIUtility.hotControl = 0;
            owner = 0;
        }

        // Run before controls, including when a key folded the overlay during a held press.
        internal bool Continue(Event e)
        {
            if (owner == 0) return false;
            if (GUIUtility.hotControl != owner || e.type == EventType.Ignore)
            {
                Release();
                return false;
            }
            if (e.type == EventType.MouseUp && e.button == button) Release();
            else if (e.type != EventType.MouseDrag && e.type != EventType.ContextClick) return false;
            e.Use();
            return true;
        }

        internal void Cover(Event e, int id, Rect bounds)
        {
            if (GUIUtility.hotControl != 0 || !bounds.Contains(e.mousePosition)) return;
            switch (e.type)
            {
                case EventType.MouseDown:
                    button = e.button;
                    owner = GUIUtility.hotControl = id;
                    break;
                case EventType.ScrollWheel:
                case EventType.ContextClick:
                case EventType.MouseMove:
                    break;
                default:
                    // Never take a drag or release that started elsewhere, or a layout/repaint event.
                    return;
            }
            e.Use();
        }
    }
}
#endif
