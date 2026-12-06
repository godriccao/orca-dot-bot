// Open-source Windows UI Automation bridge for signed-in ChatGPT Desktop (Dot).
// Uses only documented Microsoft UI Automation APIs (System.Windows.Automation)
// and standard Win32 window inspection. Contains zero external network calls,
// zero model API clients, and zero credential access.
//
// Compiled on demand by src/win-uia-driver.mjs with the built-in Windows .NET
// Framework C# compiler (csc.exe) so no opaque binaries are committed to Git.

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Automation;

namespace OrcaDotBot
{
    internal static class NativeDesktop
    {
        [DllImport("user32.dll")]
        private static extern IntPtr GetThreadDesktop(uint dwThreadId);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool GetUserObjectInformation(
            IntPtr hObj,
            int nIndex,
            byte[] pvInfo,
            uint nLength,
            out uint lpnLengthNeeded
        );

        public static string GetCurrentDesktopName()
        {
            IntPtr desktop = GetThreadDesktop(GetCurrentThreadId());
            if (desktop == IntPtr.Zero)
            {
                return "";
            }
            uint needed = 0;
            GetUserObjectInformation(desktop, 2, null, 0, out needed);
            if (needed == 0)
            {
                return "";
            }
            byte[] buf = new byte[needed];
            if (!GetUserObjectInformation(desktop, 2, buf, needed, out needed))
            {
                return "";
            }
            return Encoding.Unicode.GetString(buf).TrimEnd('\0');
        }
    }

    internal sealed class MessageItem
    {
        public int index;
        public string role;
        public string authorLabel;
        public string text;
        public string automationId;
    }

    internal sealed class Program
    {
        private static readonly JavaScriptSerializer Json = new JavaScriptSerializer
        {
            MaxJsonLength = 16 * 1024 * 1024
        };

        private static readonly string[] AllowedProcesses = new[]
        {
            "chatgpt",
            "chatgpt classic"
        };

        public static int Main(string[] args)
        {
            Console.OutputEncoding = Encoding.UTF8;
            if (args.Length == 0)
            {
                return WriteError("invalid_args", "Expected command: inspect | select-conversation | send | stop | self-test");
            }

            string command = args[0].Trim().ToLowerInvariant();
            if (command == "self-test")
            {
                var payload = new Dictionary<string, object>
                {
                    { "ok", true },
                    { "bridge", "ChatGptDotBridge" },
                    { "desktopName", NativeDesktop.GetCurrentDesktopName() },
                    { "clrVersion", Environment.Version.ToString() }
                };
                Console.WriteLine(Json.Serialize(payload));
                return 0;
            }

            string windowHint = GetArg(args, "--window-title") ?? "ChatGPT";

            try
            {
                string desktopName = NativeDesktop.GetCurrentDesktopName();
                AutomationElement window = FindChatGptWindow(windowHint);
                if (window == null)
                {
                    bool isolated = !string.IsNullOrEmpty(desktopName) &&
                        !string.Equals(desktopName, "Default", StringComparison.OrdinalIgnoreCase);
                    if (isolated)
                    {
                        return WriteError(
                            "desktop_isolated",
                            "Current process is running on an isolated Windows desktop (" + desktopName + ") and cannot observe user desktop windows.",
                            new Dictionary<string, object> { { "desktopName", desktopName } }
                        );
                    }
                    return WriteError(
                        "window_not_found",
                        "Could not locate a visible signed-in ChatGPT Desktop window matching \"" + windowHint + "\".",
                        new Dictionary<string, object> { { "desktopName", desktopName }, { "windowHint", windowHint } }
                    );
                }

                string processName = GetProcessName(window.Current.ProcessId);
                if (!IsAllowedProcess(processName))
                {
                    return WriteError(
                        "process_mismatch",
                        "Matched window belongs to unexpected process \"" + processName + "\". Refusing to interact.",
                        new Dictionary<string, object> { { "processName", processName } }
                    );
                }

                switch (command)
                {
                    case "inspect":
                        return HandleInspect(window, processName, desktopName);
                    case "select-conversation":
                        return HandleSelectConversation(window, processName, desktopName, args);
                    case "send":
                        return HandleSend(window, processName, desktopName, args);
                    case "stop":
                        return HandleStop(window, processName, desktopName);
                    default:
                        return WriteError("invalid_args", "Unknown command: " + command);
                }
            }
            catch (Exception ex)
            {
                return WriteError("uia_error", ex.Message, new Dictionary<string, object>
                {
                    { "exceptionType", ex.GetType().FullName }
                });
            }
        }

        private static int HandleInspect(AutomationElement window, string processName, string desktopName)
        {
            var result = InspectWindowState(window, processName, desktopName);
            Console.WriteLine(Json.Serialize(result));
            return 0;
        }

        private static int HandleSelectConversation(
            AutomationElement window,
            string processName,
            string desktopName,
            string[] args
        )
        {
            string expectedTitle = GetArg(args, "--title");
            string matchMode = (GetArg(args, "--match") ?? "exact").ToLowerInvariant();
            if (string.IsNullOrWhiteSpace(expectedTitle))
            {
                return WriteError("invalid_args", "Missing --title for select-conversation");
            }

            AutomationElement target = FindConversationItem(window, expectedTitle, matchMode);
            if (target == null)
            {
                return WriteError(
                    "conversation_mismatch",
                    "Could not find sidebar conversation matching \"" + expectedTitle + "\".",
                    new Dictionary<string, object> { { "expectedTitle", expectedTitle }, { "matchMode", matchMode } }
                );
            }

            InvokeOrSelect(target);
            Thread.Sleep(350);

            var state = InspectWindowState(window, processName, desktopName);
            state["selectedTarget"] = target.Current.Name ?? "";
            Console.WriteLine(Json.Serialize(state));
            return 0;
        }

        private static int HandleSend(
            AutomationElement window,
            string processName,
            string desktopName,
            string[] args
        )
        {
            string b64 = GetArg(args, "--text-base64");
            if (string.IsNullOrEmpty(b64))
            {
                return WriteError("invalid_args", "Missing --text-base64 for send");
            }
            string text = Encoding.UTF8.GetString(Convert.FromBase64String(b64));
            if (string.IsNullOrWhiteSpace(text))
            {
                return WriteError("invalid_args", "Refusing to send empty prompt text");
            }

            AutomationElement composer = FindComposer(window);
            if (composer == null)
            {
                return WriteError("composer_not_found", "Could not locate ChatGPT Desktop message composer via UI Automation.");
            }

            object valuePatternObj;
            if (!composer.TryGetCurrentPattern(ValuePattern.Pattern, out valuePatternObj))
            {
                return WriteError(
                    "composer_not_found",
                    "ChatGPT Desktop composer does not expose UI Automation ValuePattern for safe non-clipboard input."
                );
            }

            var valuePattern = (ValuePattern)valuePatternObj;
            if (valuePattern.Current.IsReadOnly)
            {
                return WriteError("composer_not_found", "ChatGPT Desktop composer is currently read-only.");
            }

            try
            {
                composer.SetFocus();
            }
            catch
            {
                // Best-effort focus; ValuePattern may still succeed in background.
            }

            valuePattern.SetValue(text);
            Thread.Sleep(150);

            AutomationElement sendButton = FindSendButton(window);
            if (sendButton == null)
            {
                return WriteError("send_button_not_found", "Could not locate enabled Send button in ChatGPT Desktop.");
            }

            InvokeOrSelect(sendButton);
            Thread.Sleep(200);

            var state = InspectWindowState(window, processName, desktopName);
            state["sent"] = true;
            Console.WriteLine(Json.Serialize(state));
            return 0;
        }

        private static int HandleStop(AutomationElement window, string processName, string desktopName)
        {
            AutomationElement stopButton = FindStopButton(window);
            bool stopped = false;
            if (stopButton != null)
            {
                InvokeOrSelect(stopButton);
                stopped = true;
            }
            var state = InspectWindowState(window, processName, desktopName);
            state["stopInvoked"] = stopped;
            Console.WriteLine(Json.Serialize(state));
            return 0;
        }

        private static Dictionary<string, object> InspectWindowState(
            AutomationElement window,
            string processName,
            string desktopName
        )
        {
            string windowTitle = SafeName(window);
            var conversations = ExtractSidebarConversations(window);
            string activeConversation = DetectActiveConversationTitle(window, windowTitle, conversations);
            var messages = ExtractMessages(window);
            bool isGenerating = FindStopButton(window) != null;
            bool hasComposer = FindComposer(window) != null;
            bool hasSendButton = FindSendButton(window) != null;

            var serializedMessages = new List<Dictionary<string, object>>();
            foreach (var msg in messages)
            {
                serializedMessages.Add(new Dictionary<string, object>
                {
                    { "index", msg.index },
                    { "role", msg.role },
                    { "authorLabel", msg.authorLabel },
                    { "text", msg.text },
                    { "automationId", msg.automationId }
                });
            }

            return new Dictionary<string, object>
            {
                { "ok", true },
                { "desktopName", desktopName },
                { "processName", processName },
                { "processId", window.Current.ProcessId },
                { "windowTitle", windowTitle },
                { "activeConversationTitle", activeConversation },
                { "conversations", conversations },
                { "messages", serializedMessages },
                { "isGenerating", isGenerating },
                { "hasComposer", hasComposer },
                { "hasSendButton", hasSendButton }
            };
        }

        private static AutomationElement FindChatGptWindow(string windowHint)
        {
            var root = AutomationElement.RootElement;
            if (root == null)
            {
                return null;
            }
            AutomationElementCollection children = root.FindAll(TreeScope.Children, Condition.TrueCondition);
            if (children == null)
            {
                return null;
            }
            AutomationElement fallback = null;
            for (int i = 0; i < children.Count; i++)
            {
                AutomationElement candidate = children[i];
                try
                {
                    string proc = GetProcessName(candidate.Current.ProcessId);
                    if (!IsAllowedProcess(proc))
                    {
                        continue;
                    }
                    string title = SafeName(candidate);
                    if (!string.IsNullOrEmpty(windowHint) &&
                        title.IndexOf(windowHint, StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        return candidate;
                    }
                    if (fallback == null)
                    {
                        fallback = candidate;
                    }
                }
                catch
                {
                    // Skip transient or inaccessible windows.
                }
            }
            return fallback;
        }

        private static AutomationElement FindComposer(AutomationElement window)
        {
            var editCondition = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Edit);
            AutomationElementCollection edits = window.FindAll(TreeScope.Descendants, editCondition);
            if (edits == null || edits.Count == 0)
            {
                return null;
            }
            AutomationElement best = null;
            for (int i = 0; i < edits.Count; i++)
            {
                AutomationElement el = edits[i];
                try
                {
                    if (!el.Current.IsEnabled || el.Current.IsOffscreen)
                    {
                        continue;
                    }
                    string name = SafeName(el);
                    string autoId = SafeAutomationId(el);
                    if (ContainsAny(name, "message", "ask", "prompt", "chatgpt", "reply", "发送", "输入", "提问") ||
                        ContainsAny(autoId, "prompt-textarea", "composer", "message-input"))
                    {
                        return el;
                    }
                    // Prefer the last visible enabled Edit control (typically the bottom composer).
                    best = el;
                }
                catch
                {
                    // Continue scanning.
                }
            }
            return best;
        }

        private static AutomationElement FindSendButton(AutomationElement window)
        {
            var buttonCondition = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
            AutomationElementCollection buttons = window.FindAll(TreeScope.Descendants, buttonCondition);
            if (buttons == null)
            {
                return null;
            }
            for (int i = 0; i < buttons.Count; i++)
            {
                AutomationElement el = buttons[i];
                try
                {
                    if (!el.Current.IsEnabled || el.Current.IsOffscreen)
                    {
                        continue;
                    }
                    string name = SafeName(el);
                    string autoId = SafeAutomationId(el);
                    if (ContainsAny(autoId, "send-button", "composer-submit") ||
                        ContainsAny(name, "send prompt", "send message", "发送"))
                    {
                        return el;
                    }
                    if (string.Equals(name.Trim(), "Send", StringComparison.OrdinalIgnoreCase))
                    {
                        return el;
                    }
                }
                catch
                {
                    // Continue scanning.
                }
            }
            return null;
        }

        private static AutomationElement FindStopButton(AutomationElement window)
        {
            var buttonCondition = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Button);
            AutomationElementCollection buttons = window.FindAll(TreeScope.Descendants, buttonCondition);
            if (buttons == null)
            {
                return null;
            }
            for (int i = 0; i < buttons.Count; i++)
            {
                AutomationElement el = buttons[i];
                try
                {
                    if (!el.Current.IsEnabled || el.Current.IsOffscreen)
                    {
                        continue;
                    }
                    string name = SafeName(el);
                    string autoId = SafeAutomationId(el);
                    if (ContainsAny(autoId, "stop-button", "stop-streaming") ||
                        ContainsAny(name, "stop generating", "stop streaming", "停止生成", "停止"))
                    {
                        return el;
                    }
                }
                catch
                {
                    // Continue scanning.
                }
            }
            return null;
        }

        private static List<string> ExtractSidebarConversations(AutomationElement window)
        {
            var titles = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            var cond = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TreeItem)
            );
            AutomationElementCollection items = window.FindAll(TreeScope.Descendants, cond);
            if (items == null)
            {
                return titles;
            }
            int limit = Math.Min(items.Count, 300);
            for (int i = 0; i < limit; i++)
            {
                try
                {
                    AutomationElement el = items[i];
                    if (el.Current.IsOffscreen)
                    {
                        continue;
                    }
                    string name = SafeName(el).Trim();
                    if (name.Length == 0 || name.Length > 120)
                    {
                        continue;
                    }
                    if (seen.Add(name))
                    {
                        titles.Add(name);
                    }
                }
                catch
                {
                    // Ignore transient element.
                }
            }
            return titles;
        }

        private static AutomationElement FindConversationItem(
            AutomationElement window,
            string expectedTitle,
            string matchMode
        )
        {
            var cond = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TreeItem)
            );
            AutomationElementCollection items = window.FindAll(TreeScope.Descendants, cond);
            if (items == null)
            {
                return null;
            }
            string expected = expectedTitle.Trim();
            for (int i = 0; i < items.Count; i++)
            {
                try
                {
                    AutomationElement el = items[i];
                    string name = SafeName(el).Trim();
                    bool matched = matchMode == "contains"
                        ? name.IndexOf(expected, StringComparison.OrdinalIgnoreCase) >= 0
                        : string.Equals(name, expected, StringComparison.OrdinalIgnoreCase);
                    if (matched)
                    {
                        return el;
                    }
                }
                catch
                {
                    // Ignore transient element.
                }
            }
            return null;
        }

        private static string DetectActiveConversationTitle(
            AutomationElement window,
            string windowTitle,
            List<string> sidebarConversations
        )
        {
            // 1. Check for a selected sidebar item via SelectionItemPattern.
            var cond = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.TreeItem),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Hyperlink)
            );
            AutomationElementCollection items = window.FindAll(TreeScope.Descendants, cond);
            if (items != null)
            {
                int limit = Math.Min(items.Count, 250);
                for (int i = 0; i < limit; i++)
                {
                    try
                    {
                        AutomationElement el = items[i];
                        object selObj;
                        if (el.TryGetCurrentPattern(SelectionItemPattern.Pattern, out selObj))
                        {
                            var sel = (SelectionItemPattern)selObj;
                            if (sel.Current.IsSelected)
                            {
                                string selectedName = SafeName(el).Trim();
                                if (selectedName.Length > 0)
                                {
                                    return selectedName;
                                }
                            }
                        }
                    }
                    catch
                    {
                        // Ignore element.
                    }
                }
            }

            // 2. Strip generic suffix from window title (e.g. "My Chat - ChatGPT" -> "My Chat").
            string trimmed = (windowTitle ?? "").Trim();
            if (trimmed.EndsWith(" - ChatGPT", StringComparison.OrdinalIgnoreCase))
            {
                return trimmed.Substring(0, trimmed.Length - " - ChatGPT".Length).Trim();
            }
            if (trimmed.EndsWith(" | ChatGPT", StringComparison.OrdinalIgnoreCase))
            {
                return trimmed.Substring(0, trimmed.Length - " | ChatGPT".Length).Trim();
            }
            return trimmed;
        }

        private static List<MessageItem> ExtractMessages(AutomationElement window)
        {
            var results = new List<MessageItem>();
            var cond = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Group),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem)
            );
            AutomationElementCollection nodes = window.FindAll(TreeScope.Descendants, cond);
            if (nodes == null)
            {
                return results;
            }
            int limit = Math.Min(nodes.Count, 600);
            for (int i = 0; i < limit; i++)
            {
                try
                {
                    AutomationElement el = nodes[i];
                    string name = SafeName(el);
                    string autoId = SafeAutomationId(el);
                    string role = InferMessageRole(name, autoId);
                    if (role == null)
                    {
                        continue;
                    }
                    string text = CollectDescendantText(el);
                    if (string.IsNullOrWhiteSpace(text))
                    {
                        continue;
                    }
                    results.Add(new MessageItem
                    {
                        index = results.Count,
                        role = role,
                        authorLabel = name,
                        text = text,
                        automationId = autoId
                    });
                }
                catch
                {
                    // Ignore transient element.
                }
            }
            return results;
        }

        private static string InferMessageRole(string name, string automationId)
        {
            string combined = ((name ?? "") + " " + (automationId ?? "")).Trim();
            if (combined.Length == 0)
            {
                return null;
            }
            if (ContainsAny(combined, "you said", "user message", "conversation-turn-user", "data-message-author-role=user"))
            {
                return "user";
            }
            if (ContainsAny(combined, "chatgpt said", "dot said", "assistant message", "conversation-turn-assistant", "data-message-author-role=assistant"))
            {
                return "assistant";
            }
            return null;
        }

        private static string CollectDescendantText(AutomationElement container)
        {
            var textCond = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Text);
            AutomationElementCollection texts = container.FindAll(TreeScope.Descendants, textCond);
            if (texts == null || texts.Count == 0)
            {
                return "";
            }
            var parts = new List<string>();
            int limit = Math.Min(texts.Count, 300);
            for (int i = 0; i < limit; i++)
            {
                try
                {
                    string piece = SafeName(texts[i]).Trim();
                    if (piece.Length == 0)
                    {
                        continue;
                    }
                    if (string.Equals(piece, "You said:", StringComparison.OrdinalIgnoreCase) ||
                        string.Equals(piece, "ChatGPT said:", StringComparison.OrdinalIgnoreCase))
                    {
                        continue;
                    }
                    parts.Add(piece);
                }
                catch
                {
                    // Skip unreadable leaf.
                }
            }
            return string.Join("\n", parts).Trim();
        }

        private static void InvokeOrSelect(AutomationElement element)
        {
            object patternObj;
            if (element.TryGetCurrentPattern(InvokePattern.Pattern, out patternObj))
            {
                ((InvokePattern)patternObj).Invoke();
                return;
            }
            if (element.TryGetCurrentPattern(SelectionItemPattern.Pattern, out patternObj))
            {
                ((SelectionItemPattern)patternObj).Select();
                return;
            }
            throw new InvalidOperationException("Target UI Automation element supports neither InvokePattern nor SelectionItemPattern.");
        }

        private static bool IsAllowedProcess(string processName)
        {
            if (string.IsNullOrWhiteSpace(processName))
            {
                return false;
            }
            string lower = processName.Trim().ToLowerInvariant();
            foreach (string allowed in AllowedProcesses)
            {
                if (lower == allowed)
                {
                    return true;
                }
            }
            return false;
        }

        private static string GetProcessName(int processId)
        {
            try
            {
                return Process.GetProcessById(processId).ProcessName;
            }
            catch
            {
                return "";
            }
        }

        private static string SafeName(AutomationElement el)
        {
            try { return el.Current.Name ?? ""; }
            catch { return ""; }
        }

        private static string SafeAutomationId(AutomationElement el)
        {
            try { return el.Current.AutomationId ?? ""; }
            catch { return ""; }
        }

        private static bool ContainsAny(string haystack, params string[] needles)
        {
            if (string.IsNullOrEmpty(haystack))
            {
                return false;
            }
            foreach (string needle in needles)
            {
                if (haystack.IndexOf(needle, StringComparison.OrdinalIgnoreCase) >= 0)
                {
                    return true;
                }
            }
            return false;
        }

        private static string GetArg(string[] args, string flag)
        {
            for (int i = 1; i < args.Length - 1; i++)
            {
                if (string.Equals(args[i], flag, StringComparison.Ordinal))
                {
                    return args[i + 1];
                }
            }
            return null;
        }

        private static int WriteError(string code, string message, Dictionary<string, object> extra = null)
        {
            var payload = new Dictionary<string, object>
            {
                { "ok", false },
                { "code", code },
                { "message", message }
            };
            if (extra != null)
            {
                foreach (var kv in extra)
                {
                    payload[kv.Key] = kv.Value;
                }
            }
            Console.WriteLine(Json.Serialize(payload));
            return 1;
        }
    }
}
