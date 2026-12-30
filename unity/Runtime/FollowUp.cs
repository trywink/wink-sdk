#if UNITY_EDITOR || DEVELOPMENT_BUILD
using UnityEngine;
using Item = TryWink.NativeClient.Item;

namespace TryWink
{
    public sealed partial class Wink
    {
        private bool CanAct => Paired && !submitting && conversation.Pending == null;

        private void Act(string action, string id, string body = "", string question = "", int index = -1, string key = null,
            byte[] note = null)
        {
            if (!CanAct || ((action == "reply" || action == "rewrite") && new TextBalance(body, textPolicy).Over)) return;
            if (note != null ? client.ReplyMedia(id, body, question, note, 1) : client.Act(action, id, body, question, index))
            {
                conversation.Begin(action, key, id);
                GUI.FocusControl(null);
                notice = "";
            }
            else notice = "Action unavailable";
        }

        // A reply may be composed while an unrelated new instruction is still a draft.
        // Keep the new instruction and its GPU resources untouched until leaving the reply.
        private Draft savedDraft;
        private Texture2D savedFrame, savedThumbnail;
        private string mediaThread, mediaQuestion, mediaKey;
        private bool InReply => savedDraft != null;

        private void BeginReply(string key, string question, string body, Bar.Tool tool)
        {
            if (InReply || !CanAct || thread == null || draft.Mode == Draft.View.Capturing) return;
            var note = conversation.Voice(thread, key);
            if (note != null && tool != Bar.Tool.Chat) return;
            GUI.FocusControl(null);
            savedDraft = draft;
            savedFrame = frame;
            savedThumbnail = thumbnailTexture;
            mediaThread = thread;
            mediaQuestion = question;
            mediaKey = key;
            frame = thumbnailTexture = null;
            draft = new Draft { Text = body };
            draft.Toggle();
            Show(Sheet.None);
            scroll = default;
            draftError = "";
            if (tool == Bar.Tool.Draw || tool == Bar.Tool.Capture) Request(tool == Bar.Tool.Draw, chooseArea: tool == Bar.Tool.Capture);
            else if (tool == Bar.Tool.Record) PickZone(false);
            else
            {
                draft.Write();
                if (note != null) draft.Attach(note, 1);
                else StartVoice();
            }
        }

        private void EndReply(bool keepText, bool reopen)
        {
            if (!InReply) return;
            string root = mediaThread;
            if (keepText && entries.Exists(row => row.Main && row.id == root))
            {
                conversation.Edit(mediaKey, draft.Text);
                conversation.KeepVoice(root, mediaKey, draft);
                conversation.PruneVoices(entries);
            }
            if (draft.Mode == Draft.View.Capturing) StopAllCoroutines();
            CancelMovie();
            Clear();
            draft = savedDraft;
            frame = savedFrame;
            thumbnailTexture = savedThumbnail;
            savedDraft = null;
            savedFrame = savedThumbnail = null;
            mediaThread = mediaQuestion = mediaKey = null;
            if (!reopen) return;
            Show(Sheet.Inbox);
            if (entries.Exists(e => e.id == root && e.Main)) thread = root;
        }

        private void SendReply(byte[] png)
        {
            var data = png ?? draft.Media;
            bool accepted = CanAct && (draft.Narration != null
                ? client.Narrate(draft.Text, data, png == null ? 2 : 0, draft.Narration, mediaThread, mediaQuestion)
                : data == null
                ? client.Act("reply", mediaThread, draft.Text, mediaQuestion, -1)
                : client.ReplyMedia(mediaThread, draft.Text, mediaQuestion, data, png == null ? draft.MediaKind : 0));
            if (!accepted) { draftError = "Could not send. Draft kept."; return; }
            conversation.Begin("reply", mediaKey, mediaThread);
            submitting = true;
            notice = "";
            Show(Sheet.Inbox);
            thread = mediaThread;
        }

        // Keyboard navigation stays within the open question. Never submit while the text editor owns the key.
        private string focusQuestion;
        private int answerFocus = -1;
        private bool scrollToChoice, focusAnswerInput, placeReplyCaret;
        private KeyCode heldAnswerKey;

        private void ResetAnswerFocus()
        {
            focusQuestion = null;
            answerFocus = -1;
            scrollToChoice = focusAnswerInput = placeReplyCaret = false;
            heldAnswerKey = KeyCode.None;
        }

        private void Choose(Item item, int index)
        {
            if (!CanAct || index < 0 || index >= item.Options || !Conversation.Open(entries, item)) return;
            if (item.multiple == "true") conversation.Toggle(item, index);
            else Act("reply", thread, item.Option(index), item.id, index, item.id);
        }

        private void AnswerKeys(Item item, Event input)
        {
            if (focusQuestion != item?.id)
            {
                ResetAnswerFocus();
                focusQuestion = item?.id;
            }
            if (item == null || item.Options == 0 || !CanAct) return;
            if (input.type == EventType.MouseDown) { answerFocus = -1; return; }
            if (input.type == EventType.KeyUp && input.keyCode == heldAnswerKey)
            {
                heldAnswerKey = KeyCode.None;
                return;
            }
            if (input.type != EventType.KeyDown || input.alt || input.command || input.control) return;
            bool selecting = conversation.Choices(item).Length > 0;
            if (input.keyCode == KeyCode.Tab)
            {
                bool inField = GUI.GetNameOfFocusedControl() == "TryWink.FollowUp." + item.id;
                int from = inField ? item.Options : answerFocus;
                answerFocus = Conversation.Step(from, input.shift ? -1 : 1, item.Options, selecting);
                focusAnswerInput = answerFocus == item.Options;
                scrollToChoice = answerFocus < item.Options;
                GUI.FocusControl(null);
                input.Use();
                return;
            }
            if (answerFocus < 0 || answerFocus == item.Options) return;
            int delta = input.keyCode == KeyCode.LeftArrow ? -1 : input.keyCode == KeyCode.RightArrow ? 1 :
                input.keyCode == KeyCode.UpArrow ? -2 : input.keyCode == KeyCode.DownArrow ? 2 : 0;
            if (delta != 0)
            {
                answerFocus = Mathf.Clamp(answerFocus + delta, 0, item.Options - 1);
                scrollToChoice = true;
                input.Use();
                return;
            }
            if (input.keyCode != KeyCode.Return && input.keyCode != KeyCode.KeypadEnter && input.keyCode != KeyCode.Space) return;
            if (heldAnswerKey != input.keyCode)
            {
                heldAnswerKey = input.keyCode;
                if (answerFocus < item.Options) Choose(item, answerFocus);
                else
                {
                    string body = selecting ? conversation.Choices(item) : conversation.Body(item.id);
                    var note = selecting ? null : conversation.Voice(thread, item.id);
                    if ((note != null || !string.IsNullOrWhiteSpace(body)) && !new TextBalance(body, textPolicy).Over)
                        Act("reply", thread, body, item.id, key: item.id, note: note);
                }
            }
            input.Use();
        }

        // A resting draft uses a 24-point baseline. Keep Unity's native text
        // editor for wrapping, selection, caret placement and IME composition.
        private string[] RestingLines(Rect area, string body, string fieldName)
        {
            if (Event.current.type != EventType.Repaint || body.Length == 0 || body.Length > 1024 ||
                focusAnswerInput || GUI.GetNameOfFocusedControl() == fieldName) return null;
            var parts = body.Split('\n');
            if (parts.Length * 24 > area.height + 4) return null;
            foreach (var part in parts)
                if (field.CalcSize(new GUIContent(part)).x > area.width) return null;
            return parts;
        }

        private void FollowUp(Rect r, Item editing, Item question)
        {
            string key = editing == null ? question?.id ?? thread : "edit-" + editing.id;
            string selected = question == null || editing != null ? "" : conversation.Choices(question);
            string body = conversation.Body(key);
            bool compact = r.width < 305;
            string fieldName = "TryWink.FollowUp." + key;
            bool tall = r.height >= 100;
            float inputHeight = r.height - (tall ? 52 : 48);
            var input = new Rect(r.x, r.y, r.width, inputHeight);
            Box(input, GUI.GetNameOfFocusedControl() == fieldName ? Pink : Border, 14);
            Box(new Rect(input.x + 1, input.y + 1, input.width - 2, input.height - 2), Surface, 13);
            var area = new Rect(input.x + 14, input.y + 10, input.width - 28, input.height - 18);
            if (!CanAct) CardLabel(area, body, field);
            else
            {
                var resting = RestingLines(area, body, fieldName);
                var color = GUI.color;
                var settings = GUI.skin.settings;
                Color oldCursor = settings.cursorColor, oldSelection = settings.selectionColor;
                GUI.SetNextControlName(fieldName);
                string value;
                try
                {
                    settings.cursorColor = Display(Pink);
                    settings.selectionColor = Display(new Color(1, .24f, .55f, .25f));
                    if (resting != null) GUI.color = Color.clear;
                    value = inputHeight > 40 ? GUI.TextArea(area, body, field) : GUI.TextField(area, body, replyStyle);
                }
                finally
                {
                    GUI.color = color;
                    settings.cursorColor = oldCursor;
                    settings.selectionColor = oldSelection;
                }
                if (resting != null)
                {
                    var baseline = new Rect(area.x, input.center.y - 12 * resting.Length, area.width, 24);
                    var tint = replyPrompt.normal.textColor;
                    replyPrompt.normal.textColor = TextInk(Ink);
                    foreach (var part in resting)
                    {
                        CardLabel(baseline, part, replyPrompt);
                        baseline.y += 24;
                    }
                    replyPrompt.normal.textColor = tint;
                }
                if (resting == null) DrawGlyphs(area, value, inputHeight > 40 ? field : replyStyle, Surface);
                if (placeReplyCaret && GUI.GetNameOfFocusedControl() == fieldName && GUIUtility.keyboardControl != 0)
                {
                    var editor = (TextEditor)GUIUtility.GetStateObject(typeof(TextEditor), GUIUtility.keyboardControl);
                    editor.cursorIndex = editor.selectIndex = value.Length;
                    placeReplyCaret = false;
                }
                if (focusAnswerInput && Event.current.type == EventType.Repaint)
                {
                    GUI.FocusControl(fieldName);
                    placeReplyCaret = true;
                    focusAnswerInput = false;
                }
                if (value != body) conversation.Edit(key, body = value);
                if (body.Length == 0) CardLabel(new Rect(area.x, input.y, area.width, input.height), "Write a message", replyPrompt);
            }
            string root = thread;
            var note = editing == null ? conversation.Voice(root, key) : null;
            bool Current() => sheet == Sheet.Inbox && thread == root && previewTask == null && CanAct &&
                conversation.Body(key) == body && conversation.Voice(root, key) == note &&
                (editing == null ? conversation.Editing == null :
                    conversation.Editing == editing.id && entries.Contains(editing)) &&
                Conversation.LatestQuestion(entries, root) == question;
            if (CanAct)
                Accessible("compose-input", input, body.Length == 0 ? "Write a message" : "Write a message. " + body, () =>
                {
                    if (Current()) focusAnswerInput = true;
                });
            float y = input.yMax + (tall ? 8 : 4);
            float sendWidth = editing != null ? 72 : compact ? 44 : 83;
            var button = new Rect(r.xMax - sendWidth, y, sendWidth, 44);
            var discard = default(Rect);
            if (note != null)
            {
                float desired = Mathf.Ceil(label.CalcSize(new GUIContent("Discard")).x) + 28;
                // Leave room for preview, the counter and the gaps around both actions.
                float width = Mathf.Min(desired, button.x - r.x - 112);
                discard = new Rect(button.x - 12 - width, y, width, 44);
            }
            Counter(new Rect(note == null ? button.x - 47 : discard.x - 48, y, 44, 44), body);
            if (question != null && selected.Length == 0 && answerFocus == question.Options + 1)
            {
                Box(new Rect(button.x - 3, y + 1, button.width + 6, 42), Ink, 21);
                Box(new Rect(button.x - 1, y + 3, button.width + 2, 38), Color.white, 19);
            }
            bool valid = CanAct && (note != null || !string.IsNullOrWhiteSpace(body)) && !balance.Over;
            if (editing == null)
            {
                float step = Mathf.Min(44, (button.x - 46 - r.x) / 4);
                bool tools = CanAct && (note != null || !balance.Over);
                void Tool(int index, Bar.Tool tool, Texture2D icon, bool enabled, string name)
                {
                    var hit = note == null ? new Rect(r.x + index * step, y, step, 44) : new Rect(r.x, y, 44, 44);
                    float center = Mathf.Round(hit.center.x) - (note == null && tall && step == 44 ? 2 : 0);
                    if (index == 3 && hit.width >= 40) Box(new Rect(center - 20, hit.y + 2, 40, 40), Surface, 20);
                    Picture(new Rect(center - 10, Mathf.Round(hit.y) + 12, 20, 20), icon);
                    if (!enabled || !tools) return;
                    Accessible(note != null ? "compose-review" : "compose-" + index, hit, name, () =>
                    {
                        if (Current()) BeginReply(key, question?.id ?? "", body, tool);
                    });
                    if (PlainButton(hit, 20))
                        BeginReply(key, question?.id ?? "", body, tool);
                }
                if (note != null)
                {
                    Tool(3, Bar.Tool.Chat, playIcon, true, "Voice note");
                    void DiscardNote()
                    {
                        if (!Current() || InReply || voice != VoicePhase.Idle || movie != MoviePhase.Idle ||
                            !entries.Exists(item => item.Main && item.id == root)) return;
                        GUI.FocusControl(null);
                        focusAnswerInput = placeReplyCaret = false;
                        conversation.Discard(root, key);
                    }
                    Panel(new Rect(discard.x, y + 4, discard.width, 36), 18);
                    CardLabel(discard, "Discard", label);
                    if (CanAct)
                    {
                        Accessible("compose-discard", discard, "Discard", DiscardNote);
                        if (PlainButton(discard, 18)) { DiscardNote(); return; }
                    }
                }
                else
                {
                    bool canFilm = canRecord ??= VideoEncoder.Available();
                    bool canSpeak = VoiceAvailable();
                    Tool(0, Bar.Tool.Capture, replyCamera, true, "Capture");
                    Tool(1, Bar.Tool.Record, canFilm ? activeRecord : replyRecordOff, canFilm, "Record screen");
                    Tool(2, Bar.Tool.Draw, replyDraw, true, "Draw");
                    Tool(3, Bar.Tool.Chat, canSpeak ? activeMic : mic, canSpeak, "Voice note");
                }
            }
            void SubmitText()
            {
                if (editing != null) Act("rewrite", editing.id, body, key: key);
                else Act("reply", root, body, question?.id ?? "", key: key, note: note);
            }
            if (valid)
                Accessible("compose-send", button, editing == null ? "Send" : "Save", () =>
                {
                    if (Current()) SubmitText();
                });
            if (editing == null ? SendButton(button, valid) : SheetButton(button, "Save", valid)) SubmitText();
        }

        private void TaskControls(Rect r, Item item)
        {
            if (item.state == "failed")
            {
                if (SheetButton(r, "Retry", CanAct)) Act("retry", item.id);
                return;
            }
            float half = (r.width - 8) / 2;
            if (item.editable == "true")
            {
                bool edit = conversation.Editing == item.id;
                if (SheetButton(new Rect(r.x, r.y, half, r.height), edit ? "Discard edit" : "Edit", CanAct))
                {
                    if (edit)
                    {
                        conversation.Editing = null;
                        conversation.Discard(item.Root, "edit-" + item.id);
                    }
                    else conversation.BeginEdit(item);
                    GUI.FocusControl(null);
                }
            }
            if (item.cancelable == "true") CancelTask(new Rect(r.xMax - half, r.y, half, r.height), item);
        }

        private void CancelTask(Rect hit, Item item)
        {
            bool ask = conversation.Cancel == item.id;
            Box(hit, ask ? Danger : Color.white, hit.height / 2);
            CardLabel(hit, ask ? "Cancel now" : "Cancel", ask ? tooltip : label);
            if (CanAct && GUI.Button(hit, GUIContent.none, GUIStyle.none))
            {
                if (ask) Act("cancel", item.id);
                else conversation.Cancel = item.id;
            }
        }

        private string expandedQuestion, disclosureFocus;
        private bool scrollDisclosure;

        private void DisclosureKeys(Event input)
        {
            if (input.type == EventType.MouseDown) disclosureFocus = null;
            if (input.type != EventType.KeyDown || input.alt || input.command || input.control) return;
            if (input.keyCode == KeyCode.Tab)
            {
                int i = lines.FindIndex(line => line.id == disclosureFocus);
                if (i < 0 && input.shift) i = lines.Count;
                int step = input.shift ? -1 : 1;
                for (i += step; i >= 0 && i < lines.Count; i += step)
                {
                    if (lines[i].state != "question" || lines[i].Options == 0) continue;
                    disclosureFocus = lines[i].id;
                    scrollDisclosure = true;
                    GUI.FocusControl(null);
                    input.Use();
                    return;
                }
                if (disclosureFocus == null) return;
                disclosureFocus = null;
                focusAnswerInput = true;
                input.Use();
            }
            else if (disclosureFocus != null && (input.keyCode == KeyCode.Return ||
                input.keyCode == KeyCode.KeypadEnter || input.keyCode == KeyCode.Space))
            {
                expandedQuestion = expandedQuestion == disclosureFocus ? null : disclosureFocus;
                scrollDisclosure = true;
                input.Use();
            }
        }
        private GUIStyle choiceText, questionTag, questionText;
        private Texture2D choiceTick, choiceArrow, optionTick;
        private readonly Rect[] choiceRects = new Rect[9];
        private static readonly Color AccentText = new Color32(200, 30, 99, 255);

        private static void BubbleShape(Rect r, Color tint, float edge)
        {
            Box(r, tint, 18 - edge);
            Box(new Rect(r.x, r.yMax - 24, 24, 24), tint, 6 - edge);
        }

        // Match AgentBubble and Flow: leave room opposite the agent, then shrink
        // the bubble to the widest occupied row, including the independent Send.
        private Rect QuestionBubble(Item item, bool open, float width, float top, bool draw, Rect viewport = default)
        {
            if (choiceText == null)
            {
                choiceText = new GUIStyle(label) { wordWrap = true, alignment = TextAnchor.MiddleLeft, padding = new RectOffset() };
                questionTag = new GUIStyle(choiceText) { fontSize = 12 };
                questionTag.normal.textColor = TextInk(AccentText);
                questionText = new GUIStyle(field) { fontSize = 14, alignment = TextAnchor.MiddleLeft };
                questionText.normal.textColor = TextInk(Ink);
            }
            bool several = item.multiple == "true";
            float max = Mathf.Max(84, width - 36 - 28);
            var heading = new GUIContent((item.header ?? "").ToUpperInvariant());
            var body = new GUIContent(item.text);
            float tag = heading.text.Length == 0 ? 0 : Mathf.Max(16, Mathf.Ceil(questionTag.CalcHeight(heading, max))) + 2;
            float message = Mathf.Max(20, Mathf.Ceil(questionText.CalcHeight(body, max)));
            float used = Mathf.Min(max, Mathf.Ceil(Mathf.Max(questionText.CalcSize(body).x, questionTag.CalcSize(heading).x)));
            float x = 0, y = top + 10 + tag + message + 10, row = 0;
            float pad = several ? 50 : 28;
            int first = 0;
            int count = item.Options + (open && several ? 1 : 0);
            void FinishRow(int end)
            {
                for (int j = first; j < end; j++) choiceRects[j].y += Mathf.Round((row - choiceRects[j].height) / 2);
                first = end;
            }
            for (int i = 0; i < count; ++i)
            {
                bool submit = i == item.Options;
                var text = new GUIContent(submit ? "Send" : item.Option(i));
                float w = submit ? 83 : Mathf.Min(max, Mathf.Max(44, Mathf.Ceil(choiceText.CalcSize(text).x) + pad));
                float h = submit ? 36 : Mathf.Max(36, Mathf.Ceil(choiceText.CalcHeight(text, w - pad)) + 12);
                if (x > 0 && x + w > max) { FinishRow(i); x = 0; y += row + 8; row = 0; }
                choiceRects[i] = new Rect(14 + x, y, w, h);
                used = Mathf.Max(used, x + w);
                x += w + 8;
                row = Mathf.Max(row, h);
            }
            var bubble = new Rect(0, top, used + 28, y + row + 10 - top);
            if (!draw) return bubble;
            FinishRow(count);
            bool disclosureActive = !open && item.id == disclosureFocus;
            int edge = open ? 1 : disclosureActive ? 2 : 0;
            if (edge > 0) BubbleShape(bubble, Pink, 0);
            BubbleShape(new Rect(edge, top + edge, bubble.width - 2 * edge, bubble.height - 2 * edge), Surface, edge);
            if (disclosureActive && scrollDisclosure) { GUI.ScrollTo(bubble); scrollDisclosure = false; }
            if (tag > 0)
            {
                var r = new Rect(14, top + 10, used, tag - 2);
                if (heading.text.Length <= 24 && heading.text.Length + questionTag.CalcSize(heading).x <= used &&
                    System.Text.RegularExpressions.Regex.IsMatch(heading.text, "^[A-Z0-9 ]+$"))
                {
                    foreach (char letter in heading.text)
                    {
                        var glyph = new GUIContent(letter.ToString());
                        CardLabel(r, glyph.text, questionTag);
                        r.x += Mathf.Round(questionTag.CalcSize(glyph).x) + 1;
                    }
                }
                else CardLabel(r, heading.text, questionTag);
            }
            CardLabel(new Rect(14, top + 10 + tag, used, message), body.text, questionText);
            var answer = open ? null : entries.Find(e => e.Root == item.Root && e.type == "task" && e.answers == item.id);
            for (int i = 0; i < count; ++i)
            {
                bool submit = i == item.Options;
                var choice = choiceRects[i];
                float w = choice.width, h = choice.height;
                string picked = submit ? conversation.Choices(item) : "";
                bool focused = open && focusQuestion == item.id &&
                    (submit ? answerFocus == item.Options + 1 && picked.Length > 0 : answerFocus == i);
                if (focused)
                {
                    Box(new Rect(choice.x - 3, choice.y - 3, w + 6, h + 6), Ink, 21);
                    Box(new Rect(choice.x - 1, choice.y - 1, w + 2, h + 2), Color.white, 19);
                    if (scrollToChoice) { GUI.ScrollTo(choice); scrollToChoice = false; }
                }
                if (submit)
                {
                    bool ready = CanAct && picked.Length > 0 && !new TextBalance(picked, textPolicy).Over;
                    void SendPicked()
                    {
                        if (sheet == Sheet.Inbox && thread == item.Root && entries.Contains(item) && CanAct &&
                            Conversation.LatestQuestion(entries, thread) == item && conversation.Choices(item) == picked &&
                            picked.Length > 0 && !new TextBalance(picked, textPolicy).Over)
                            Act("reply", thread, picked, item.id, key: item.id);
                    }
                    if (ready) Accessible("sendChoices-" + item.id, TranscriptFrame(choice, viewport), "Send " + picked, SendPicked);
                    if (SendButton(choice, ready, true)) SendPicked();
                    continue;
                }
                bool marked = open ? conversation.Selected == item.id && (conversation.Mask & (1 << i)) != 0 :
                    answer != null && answer.Highlight(i);
                Color fill = open ? marked ? Pink : Color.white : marked ? new Color32(250, 232, 236, 255) : Surface;
                Color ink = open ? marked ? Ink : AccentText : marked ? new Color32(207, 113, 149, 255) : new Color32(163, 161, 157, 255);
                Box(choice, open ? Pink : marked ? fill : new Color32(235, 230, 224, 255), 18);
                Box(new Rect(choice.x + 1, choice.y + 1, w - 2, h - 2), fill, 17);
                if (several)
                {
                    var box = new Rect(choice.x + 14, choice.center.y - 8, 16, 16);
                    Box(box, ink, 5);
                    Box(new Rect(box.x + 1.5f, box.y + 1.5f, 13, 13), fill, 3.5f);
                    if (marked)
                    {
                        TranscriptIcon(new Rect(box.x + 2, box.y + 2, 12, 12), optionTick, ink);
                    }
                }
                choiceText.normal.textColor = TextInk(ink);
                CardLabel(new Rect(choice.x + pad - 14, choice.y, w - pad, h), item.Option(i), choiceText, fill);
                if (open && CanAct)
                {
                    int option = i;
                    Accessible("option-" + item.id + "-" + option, TranscriptFrame(choice, viewport),
                        item.Option(i) + (marked ? ", selected" : ""), () =>
                        {
                            if (sheet == Sheet.Inbox && thread == item.Root && entries.Contains(item) &&
                                Conversation.LatestQuestion(entries, thread) == item) Choose(item, option);
                        });
                    if (PlainButton(choice, 18)) Choose(item, i);
                }
            }
            return bubble;
        }
    }
}
#endif
