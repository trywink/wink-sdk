#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;

namespace TryWink
{
    // A build-only scene reference keeps the font assets out of release players.
    [AddComponentMenu("")]
    internal sealed class PlayerFonts : MonoBehaviour
    {
        [SerializeField] internal Font[] faces;
        private static Font[] loaded;

        private void Awake()
        {
            loaded = faces;
            Destroy(gameObject);
        }

        internal static Font Get(string name)
        {
#if UNITY_EDITOR
            return UnityEditor.AssetDatabase.LoadAssetAtPath<Font>("Packages/dev.trywink.unity/Fonts/" + name + ".ttf");
#else
            if (loaded != null)
                foreach (var face in loaded)
                    if (face && face.name == name) return face;
            return null;
#endif
        }
    }

#if UNITY_EDITOR
    internal sealed class FontBuild : UnityEditor.Build.IProcessSceneWithReport
    {
        public int callbackOrder => 0;

        public void OnProcessScene(UnityEngine.SceneManagement.Scene scene, UnityEditor.Build.Reporting.BuildReport report)
        {
            if (report == null || (report.summary.options & UnityEditor.BuildOptions.Development) == 0) return;
            var holder = new GameObject("Wink development fonts");
            UnityEngine.SceneManagement.SceneManager.MoveGameObjectToScene(holder, scene);
            holder.AddComponent<PlayerFonts>().faces = new[] {
                PlayerFonts.Get("Inter-Regular"), PlayerFonts.Get("Inter-SemiBold"),
                PlayerFonts.Get("Inter-Medium"), PlayerFonts.Get("SpaceGrotesk-Bold")
            };
        }
    }
#endif
}
#endif
