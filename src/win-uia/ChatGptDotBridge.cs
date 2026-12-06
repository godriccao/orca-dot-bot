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

    public static class NativeInput
    {
        private const int INPUT_MOUSE = 0;
        private const int INPUT_KEYBOARD = 1;
        private const uint KEYEVENTF_KEYUP = 0x0002;
        private const uint KEYEVENTF_UNICODE = 0x0004;
        private const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
        private const uint MOUSEEVENTF_LEFTUP = 0x0004;
        private const int SW_RESTORE = 9;
        private const ushort VK_BACK = 0x08;
        private const ushort VK_RETURN = 0x0D;
        private const ushort VK_SHIFT = 0x10;
        private const ushort VK_CONTROL = 0x11;
        private const ushort VK_A = 0x41;

        [StructLayout(LayoutKind.Sequential)]
        public struct MOUSEINPUT
        {
            public int dx;
            public int dy;
            public uint mouseData;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct KEYBDINPUT
        {
            public ushort wVk;
            public ushort wScan;
            public uint dwFlags;
            public uint time;
            public IntPtr dwExtraInfo;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct HARDWAREINPUT
        {
            public uint uMsg;
            public ushort wParamL;
            public ushort wParamH;
        }

        [StructLayout(LayoutKind.Explicit)]
        public struct INPUTUNION
        {
            [FieldOffset(0)] public MOUSEINPUT mi;
            [FieldOffset(0)] public KEYBDINPUT ki;
            [FieldOffset(0)] public HARDWAREINPUT hi;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct INPUT
        {
            public int type;
            public INPUTUNION U;
        }

        [DllImport("user32.dll", SetLastError = true)]
        private static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);

        [DllImport("user32.dll")]
        private static extern IntPtr GetForegroundWindow();

        [DllImport("user32.dll")]
        private static extern bool SetForegroundWindow(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);

        [DllImport("user32.dll")]
        private static extern bool IsIconic(IntPtr hWnd);

        [DllImport("user32.dll")]
        private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

        [DllImport("user32.dll")]
        private static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);

        [DllImport("kernel32.dll")]
        private static extern uint GetCurrentThreadId();

        [DllImport("user32.dll")]
        private static extern bool SetCursorPos(int x, int y);

        [DllImport("user32.dll")]
        private static extern bool GetCursorPos(out POINT lpPoint);

        [DllImport("user32.dll")]
        private static extern bool ScreenToClient(IntPtr hWnd, ref POINT lpPoint);

        [DllImport("user32.dll")]
        private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

        [DllImport("user32.dll")]
        private static extern bool IsWindowVisible(IntPtr hWnd);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);

        private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

        [DllImport("user32.dll")]
        private static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc lpEnumFunc, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        [DllImport("user32.dll", CharSet = CharSet.Unicode)]
        private static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

        private const uint WM_SETFOCUS = 0x0007;
        private const uint WM_CHAR = 0x0102;
        private const uint WM_LBUTTONDOWN = 0x0201;
        private const uint WM_LBUTTONUP = 0x0202;
        private const int MK_LBUTTON = 0x0001;

        [StructLayout(LayoutKind.Sequential)]
        public struct POINT
        {
            public int X;
            public int Y;
        }

        [StructLayout(LayoutKind.Sequential)]
        public struct RECT
        {
            public int Left;
            public int Top;
            public int Right;
            public int Bottom;
        }

        public static IntPtr MakeLParam(int low, int high)
        {
            return new IntPtr((high << 16) | (low & 0xFFFF));
        }

        public static bool TryGetCursorPos(out POINT pt)
        {
            return GetCursorPos(out pt);
        }

        public static bool RestoreCursorPos(POINT pt)
        {
            return SetCursorPos(pt.X, pt.Y);
        }

        public static IntPtr GetForegroundWindowHandle()
        {
            return GetForegroundWindow();
        }

        public static IntPtr FindRenderWidgetChildForPoint(IntPtr parentHwnd, int targetPid, int screenX, int screenY)
        {
            if (parentHwnd == IntPtr.Zero) return IntPtr.Zero;
            IntPtr matched = IntPtr.Zero;
            IntPtr firstWidget = IntPtr.Zero;
            EnumChildWindows(parentHwnd, (child, _) =>
            {
                try
                {
                    if (!IsWindowVisible(child)) return true;
                    uint childPid;
                    GetWindowThreadProcessId(child, out childPid);
                    if ((int)childPid != targetPid) return true;
                    var sb = new StringBuilder(64);
                    GetClassName(child, sb, sb.Capacity);
                    string cls = sb.ToString();
                    if (!string.Equals(cls, "Chrome_RenderWidgetHostHWND", StringComparison.OrdinalIgnoreCase))
                    {
                        return true;
                    }
                    if (firstWidget == IntPtr.Zero) firstWidget = child;
                    RECT rc;
                    if (GetWindowRect(child, out rc) &&
                        screenX >= rc.Left && screenX <= rc.Right &&
                        screenY >= rc.Top && screenY <= rc.Bottom)
                    {
                        matched = child;
                        return false;
                    }
                }
                catch { }
                return true;
            }, IntPtr.Zero);
            return matched != IntPtr.Zero ? matched : firstWidget;
        }

        public static void SendBackgroundRenderWidgetText(IntPtr renderHwnd, int screenX, int screenY, string text)
        {
            if (renderHwnd == IntPtr.Zero) return;
            var pt = new POINT { X = screenX, Y = screenY };
            ScreenToClient(renderHwnd, ref pt);
            IntPtr lParam = MakeLParam(pt.X, pt.Y);
            SendMessage(renderHwnd, WM_SETFOCUS, IntPtr.Zero, IntPtr.Zero);
            PostMessage(renderHwnd, WM_LBUTTONDOWN, new IntPtr(MK_LBUTTON), lParam);
            PostMessage(renderHwnd, WM_LBUTTONUP, IntPtr.Zero, lParam);
            Thread.Sleep(60);

            string normalized = (text ?? "").Replace("\r\n", "\n").Replace("\r", "\n");
            for (int i = 0; i < normalized.Length; i++)
            {
                char ch = normalized[i];
                PostMessage(renderHwnd, WM_CHAR, new IntPtr((int)ch), new IntPtr(1));
                if ((i + 1) % 48 == 0)
                {
                    Thread.Sleep(8);
                }
            }
            Thread.Sleep(50);
        }

        public static int InputStructSize()
        {
            return Marshal.SizeOf(typeof(INPUT));
        }

        public static int GetForegroundProcessId()
        {
            IntPtr fg = GetForegroundWindow();
            if (fg == IntPtr.Zero) return 0;
            uint pid;
            GetWindowThreadProcessId(fg, out pid);
            return (int)pid;
        }

        public static bool ActivateWindowForProcess(IntPtr hwnd, int targetPid)
        {
            if (hwnd == IntPtr.Zero) return false;
            if (IsIconic(hwnd))
            {
                ShowWindow(hwnd, SW_RESTORE);
                Thread.Sleep(80);
            }
            SetForegroundWindow(hwnd);
            if (GetForegroundProcessId() == targetPid)
            {
                return true;
            }
            IntPtr currentFg = GetForegroundWindow();
            uint unusedPid;
            uint fgThread = currentFg != IntPtr.Zero ? GetWindowThreadProcessId(currentFg, out unusedPid) : 0;
            uint myThread = GetCurrentThreadId();
            bool attached = false;
            try
            {
                if (fgThread != 0 && fgThread != myThread)
                {
                    attached = AttachThreadInput(myThread, fgThread, true);
                }
                SetForegroundWindow(hwnd);
            }
            finally
            {
                if (attached)
                {
                    AttachThreadInput(myThread, fgThread, false);
                }
            }
            Thread.Sleep(60);
            return GetForegroundProcessId() == targetPid;
        }

        public static void ClickAt(int x, int y)
        {
            SetCursorPos(x, y);
            Thread.Sleep(25);
            var inputs = new[]
            {
                new INPUT { type = INPUT_MOUSE, U = new INPUTUNION { mi = new MOUSEINPUT { dwFlags = MOUSEEVENTF_LEFTDOWN } } },
                new INPUT { type = INPUT_MOUSE, U = new INPUTUNION { mi = new MOUSEINPUT { dwFlags = MOUSEEVENTF_LEFTUP } } }
            };
            SendInput((uint)inputs.Length, inputs, InputStructSize());
        }

        private static INPUT KeyEvent(ushort vk, ushort scan, uint flags)
        {
            return new INPUT
            {
                type = INPUT_KEYBOARD,
                U = new INPUTUNION
                {
                    ki = new KEYBDINPUT { wVk = vk, wScan = scan, dwFlags = flags }
                }
            };
        }

        public static void SelectAllAndClear()
        {
            var clearSeq = new[]
            {
                KeyEvent(VK_CONTROL, 0, 0),
                KeyEvent(VK_A, 0, 0),
                KeyEvent(VK_A, 0, KEYEVENTF_KEYUP),
                KeyEvent(VK_CONTROL, 0, KEYEVENTF_KEYUP),
                KeyEvent(VK_BACK, 0, 0),
                KeyEvent(VK_BACK, 0, KEYEVENTF_KEYUP)
            };
            SendInput((uint)clearSeq.Length, clearSeq, InputStructSize());
            Thread.Sleep(40);
        }

        public static List<INPUT> BuildUnicodeInputs(string text)
        {
            string normalized = (text ?? "").Replace("\r\n", "\n").Replace("\r", "\n");
            var events = new List<INPUT>(normalized.Length * 2);
            for (int i = 0; i < normalized.Length; i++)
            {
                char ch = normalized[i];
                if (ch == '\n')
                {
                    events.Add(KeyEvent(VK_SHIFT, 0, 0));
                    events.Add(KeyEvent(VK_RETURN, 0, 0));
                    events.Add(KeyEvent(VK_RETURN, 0, KEYEVENTF_KEYUP));
                    events.Add(KeyEvent(VK_SHIFT, 0, KEYEVENTF_KEYUP));
                }
                else
                {
                    events.Add(KeyEvent(0, ch, KEYEVENTF_UNICODE));
                    events.Add(KeyEvent(0, ch, KEYEVENTF_UNICODE | KEYEVENTF_KEYUP));
                }
            }
            return events;
        }

        public static void SendUnicodeText(string text)
        {
            List<INPUT> all = BuildUnicodeInputs(text);
            int cbSize = InputStructSize();
            const int batchSize = 96;
            for (int offset = 0; offset < all.Count; offset += batchSize)
            {
                int count = Math.Min(batchSize, all.Count - offset);
                INPUT[] slice = all.GetRange(offset, count).ToArray();
                SendInput((uint)slice.Length, slice, cbSize);
                if (offset + count < all.Count)
                {
                    Thread.Sleep(8);
                }
            }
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

    public sealed class DocumentCandidate
    {
        public string name;
        public bool isOffscreen;
        public bool isEnabled;
        public bool hasNonEmptyRect;
        public bool hasComposer;
        public AutomationElement element;
    }

    public sealed class ActiveDocumentResolution
    {
        public string activeTitle;
        public string bindingSource;
        public bool ambiguous;
        public List<string> ambiguousTitles;
        public int totalDocumentCount;
        public AutomationElement activeDocument;
        public bool composerVerified;
    }

    public sealed class Program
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
            if (command == "self-test-rules")
            {
                return RunSelfTestRules();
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

            var resolution = ResolveActiveDocument(window);
            if (resolution.ambiguous)
            {
                return WriteError(
                    "conversation_mismatch",
                    "Multiple active ChatGPT Desktop documents expose conflicting conversation titles. Refusing to send.",
                    new Dictionary<string, object> { { "ambiguousTitles", resolution.ambiguousTitles } }
                );
            }
            if (string.IsNullOrEmpty(resolution.activeTitle) || resolution.activeDocument == null)
            {
                return WriteError(
                    "conversation_mismatch",
                    "Active ChatGPT Desktop conversation could not be bound to a composer-bearing Document. Refusing to send.",
                    new Dictionary<string, object> { { "conversationBindingSource", resolution.bindingSource } }
                );
            }

            AutomationElement sendScope = resolution.activeDocument;
            AutomationElement composer = FindComposer(sendScope);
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

            // Tier 1: Allow Electron/React input handlers a short window to enable Send with zero focus change.
            AutomationElement sendButton = PollEnabledSendButton(sendScope, 3, 60);
            bool usedBackgroundChildInput = false;
            bool usedKeyboardFallback = false;
            bool foregroundMatched = false;

            IntPtr windowHwnd = SafeWindowHandle(window);
            int targetPid = window.Current.ProcessId;

            // Tier 2: Inject WM_SETFOCUS + click + WM_CHAR into the background Chrome_RenderWidgetHostHWND
            // so controlled React/ProseMirror inputs enable Send without stealing foreground focus.
            if (sendButton == null)
            {
                AutomationElement refreshedComposer = FindComposer(sendScope) ?? composer;
                if (HasNonEmptyRect(refreshedComposer))
                {
                    var r = refreshedComposer.Current.BoundingRectangle;
                    int cx = (int)(r.Left + r.Width / 2.0);
                    int cy = (int)(r.Top + r.Height / 2.0);
                    IntPtr renderHwnd = NativeInput.FindRenderWidgetChildForPoint(windowHwnd, targetPid, cx, cy);
                    if (renderHwnd != IntPtr.Zero)
                    {
                        usedBackgroundChildInput = true;
                        try { valuePattern.SetValue(""); } catch { }
                        NativeInput.SendBackgroundRenderWidgetText(renderHwnd, cx, cy, text);
                        sendButton = PollEnabledSendButton(sendScope, 8, 60);
                    }
                }
            }

            // Tier 3: Foreground SendInput fallback, saving and immediately restoring previous foreground window + cursor.
            IntPtr prevFg = IntPtr.Zero;
            int prevFgPid = 0;
            NativeInput.POINT prevCursor = new NativeInput.POINT();
            bool hasPrevCursor = false;
            bool sentViaFallback = false;

            if (sendButton == null)
            {
                usedKeyboardFallback = true;
                prevFg = NativeInput.GetForegroundWindowHandle();
                prevFgPid = NativeInput.GetForegroundProcessId();
                hasPrevCursor = NativeInput.TryGetCursorPos(out prevCursor);
                try
                {
                    foregroundMatched = NativeInput.ActivateWindowForProcess(windowHwnd, targetPid);
                    if (foregroundMatched)
                    {
                        AutomationElement refreshedComposer = FindComposer(sendScope) ?? composer;
                        if (HasNonEmptyRect(refreshedComposer))
                        {
                            var r = refreshedComposer.Current.BoundingRectangle;
                            NativeInput.ClickAt((int)(r.Left + r.Width / 2.0), (int)(r.Top + r.Height / 2.0));
                            Thread.Sleep(120);
                        }
                        else
                        {
                            try { refreshedComposer.SetFocus(); } catch { }
                        }
                        if (NativeInput.GetForegroundProcessId() == targetPid)
                        {
                            NativeInput.SelectAllAndClear();
                            NativeInput.SendUnicodeText(text);
                            sendButton = PollEnabledSendButton(sendScope, 12, 75);
                            if (sendButton != null)
                            {
                                InvokeOrSelect(sendButton);
                                sentViaFallback = true;
                            }
                        }
                    }
                }
                finally
                {
                    if (hasPrevCursor)
                    {
                        NativeInput.RestoreCursorPos(prevCursor);
                    }
                    if (prevFg != IntPtr.Zero && prevFg != windowHwnd && prevFgPid > 0 && prevFgPid != targetPid)
                    {
                        NativeInput.ActivateWindowForProcess(prevFg, prevFgPid);
                    }
                }
            }

            if (sendButton == null)
            {
                string currentVal = "";
                try { currentVal = valuePattern.Current.Value ?? ""; } catch { }
                return WriteError(
                    "send_button_not_found",
                    "Could not locate enabled Send button inside active ChatGPT Desktop document.",
                    new Dictionary<string, object>
                    {
                        { "usedBackgroundChildInput", usedBackgroundChildInput },
                        { "usedKeyboardFallback", usedKeyboardFallback },
                        { "foregroundMatched", foregroundMatched },
                        { "disabledSendButtonFound", FindSendButton(sendScope, true) != null },
                        { "composerValueLength", currentVal.Length }
                    }
                );
            }

            if (!sentViaFallback)
            {
                InvokeOrSelect(sendButton);
            }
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
            var resolution = ResolveActiveDocument(window);
            AutomationElement activeScope = resolution.activeDocument ?? window;
            var messages = ExtractMessages(activeScope);
            bool isGenerating = FindStopButton(activeScope) != null;
            bool hasComposer = resolution.composerVerified || FindComposer(activeScope) != null;
            bool hasSendButton = FindSendButton(activeScope) != null;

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
                { "activeConversationTitle", string.IsNullOrEmpty(resolution.activeTitle) ? null : resolution.activeTitle },
                { "conversationBindingSource", resolution.bindingSource },
                { "conversationAmbiguous", resolution.ambiguous },
                { "ambiguousDocumentTitles", resolution.ambiguousTitles },
                { "composerInActiveDocument", resolution.composerVerified },
                { "documentCount", resolution.totalDocumentCount },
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

        private static AutomationElement PollEnabledSendButton(AutomationElement scope, int attempts, int sleepMs)
        {
            for (int attempt = 0; attempt < attempts; attempt++)
            {
                Thread.Sleep(sleepMs);
                AutomationElement btn = FindSendButton(scope, false);
                if (btn != null)
                {
                    return btn;
                }
            }
            return null;
        }

        private static AutomationElement FindSendButton(AutomationElement window, bool includeDisabled = false)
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
                    if ((!includeDisabled && !el.Current.IsEnabled) || el.Current.IsOffscreen)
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

        public static bool IsGenericConversationTitle(string title)
        {
            if (string.IsNullOrWhiteSpace(title))
            {
                return true;
            }
            string lower = title.Trim().ToLowerInvariant();
            return lower == "chatgpt" || lower == "chatgpt classic" || lower == "openai";
        }

        public static string NormalizeDocumentTitle(string title)
        {
            string trimmed = (title ?? "").Trim();
            if (trimmed.EndsWith(" - ChatGPT", StringComparison.OrdinalIgnoreCase))
            {
                trimmed = trimmed.Substring(0, trimmed.Length - " - ChatGPT".Length).Trim();
            }
            else if (trimmed.EndsWith(" | ChatGPT", StringComparison.OrdinalIgnoreCase))
            {
                trimmed = trimmed.Substring(0, trimmed.Length - " | ChatGPT".Length).Trim();
            }
            return trimmed;
        }

        public static ActiveDocumentResolution SelectActiveDocument(List<DocumentCandidate> candidates)
        {
            var resolution = new ActiveDocumentResolution
            {
                activeTitle = "",
                bindingSource = "no_composer_document",
                ambiguous = false,
                ambiguousTitles = new List<string>(),
                totalDocumentCount = candidates != null ? candidates.Count : 0,
                activeDocument = null,
                composerVerified = false
            };
            if (candidates == null || candidates.Count == 0)
            {
                return resolution;
            }

            var composerDocs = new List<DocumentCandidate>();
            foreach (var c in candidates)
            {
                if (c != null && !c.isOffscreen && c.isEnabled && c.hasNonEmptyRect && c.hasComposer)
                {
                    composerDocs.Add(c);
                }
            }

            if (composerDocs.Count == 0)
            {
                return resolution;
            }

            var namedComposerDocs = new List<DocumentCandidate>();
            var distinctTitles = new List<string>();
            var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (var c in composerDocs)
            {
                string title = NormalizeDocumentTitle(c.name);
                if (IsGenericConversationTitle(title))
                {
                    continue;
                }
                namedComposerDocs.Add(c);
                if (seen.Add(title))
                {
                    distinctTitles.Add(title);
                }
            }

            if (namedComposerDocs.Count == 0)
            {
                resolution.bindingSource = "generic_document_title";
                return resolution;
            }

            if (distinctTitles.Count > 1)
            {
                resolution.ambiguous = true;
                resolution.ambiguousTitles = distinctTitles;
                resolution.bindingSource = "ambiguous_composer_documents";
                return resolution;
            }

            DocumentCandidate chosen = namedComposerDocs[namedComposerDocs.Count - 1];
            resolution.activeTitle = distinctTitles[0];
            resolution.bindingSource = "active_composer_document";
            resolution.activeDocument = chosen.element;
            resolution.composerVerified = true;
            return resolution;
        }

        private static ActiveDocumentResolution ResolveActiveDocument(AutomationElement window)
        {
            var docCondition = new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document);
            AutomationElementCollection docs = window.FindAll(TreeScope.Descendants, docCondition);
            var candidates = new List<DocumentCandidate>();
            if (docs != null)
            {
                for (int i = 0; i < docs.Count; i++)
                {
                    try
                    {
                        AutomationElement doc = docs[i];
                        bool offscreen = SafeOffscreen(doc);
                        bool enabled = SafeEnabled(doc);
                        bool nonEmpty = HasNonEmptyRect(doc);
                        bool hasComposer = !offscreen && enabled && nonEmpty && FindComposer(doc) != null;
                        candidates.Add(new DocumentCandidate
                        {
                            name = SafeName(doc),
                            isOffscreen = offscreen,
                            isEnabled = enabled,
                            hasNonEmptyRect = nonEmpty,
                            hasComposer = hasComposer,
                            element = doc
                        });
                    }
                    catch
                    {
                        // Ignore transient document element.
                    }
                }
            }
            return SelectActiveDocument(candidates);
        }

        private static List<MessageItem> ExtractMessages(AutomationElement scope)
        {
            var results = new List<MessageItem>();
            var cond = new OrCondition(
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Group),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.Document),
                new PropertyCondition(AutomationElement.ControlTypeProperty, ControlType.ListItem)
            );
            AutomationElementCollection nodes = scope.FindAll(TreeScope.Descendants, cond);
            if (nodes == null)
            {
                return results;
            }
            for (int i = 0; i < nodes.Count; i++)
            {
                try
                {
                    AutomationElement el = nodes[i];
                    string name = SafeName(el);
                    string autoId = SafeAutomationId(el);
                    string className = SafeClassName(el);
                    string role = InferMessageRole(name, autoId, className);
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

        public static bool HasCssClassToken(string className, string token)
        {
            if (string.IsNullOrWhiteSpace(className) || string.IsNullOrWhiteSpace(token))
            {
                return false;
            }
            string[] parts = className.Split((char[])null, StringSplitOptions.RemoveEmptyEntries);
            foreach (string part in parts)
            {
                if (string.Equals(part, token, StringComparison.OrdinalIgnoreCase))
                {
                    return true;
                }
            }
            return false;
        }

        public static string InferMessageRole(string name, string automationId, string className)
        {
            if (HasCssClassToken(className, "message-row"))
            {
                return HasCssClassToken(className, "self") ? "user" : "assistant";
            }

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
            var parts = new List<string>();
            int visited = 0;
            CollectTextExcludingButtons(container, parts, 0, ref visited);
            return string.Join("\n", parts).Trim();
        }

        private static void CollectTextExcludingButtons(
            AutomationElement node,
            List<string> parts,
            int depth,
            ref int visited
        )
        {
            if (node == null || depth > 24 || visited >= 400)
            {
                return;
            }
            visited++;
            try
            {
                var ct = node.Current.ControlType;
                if (depth > 0 && ct == ControlType.Button)
                {
                    return;
                }
                if (ct == ControlType.Text)
                {
                    string piece = SafeName(node).Trim();
                    if (piece.Length > 0 &&
                        !string.Equals(piece, "You said:", StringComparison.OrdinalIgnoreCase) &&
                        !string.Equals(piece, "ChatGPT said:", StringComparison.OrdinalIgnoreCase))
                    {
                        parts.Add(piece);
                    }
                    return;
                }
                var walker = TreeWalker.ControlViewWalker;
                AutomationElement child = walker.GetFirstChild(node);
                while (child != null && visited < 400)
                {
                    CollectTextExcludingButtons(child, parts, depth + 1, ref visited);
                    child = walker.GetNextSibling(child);
                }
            }
            catch
            {
                // Skip unreadable UIA child.
            }
        }

        private static int RunSelfTestRules()
        {
            int checks = 0;

            // 1. Generic window/document titles never pass.
            if (!IsGenericConversationTitle("ChatGPT") || !IsGenericConversationTitle("chatgpt classic") || IsGenericConversationTitle("Work Assistant"))
            {
                return WriteError("rule_test_failed", "IsGenericConversationTitle check failed.");
            }
            checks++;

            // 2. Single visible enabled composer-bearing Document resolves cleanly.
            var singleTarget = SelectActiveDocument(new List<DocumentCandidate>
            {
                new DocumentCandidate { name = "Work Assistant", isOffscreen = false, isEnabled = true, hasNonEmptyRect = true, hasComposer = true }
            });
            if (singleTarget.activeTitle != "Work Assistant" || singleTarget.bindingSource != "active_composer_document" || singleTarget.ambiguous)
            {
                return WriteError("rule_test_failed", "Single active Document resolution failed.");
            }
            checks++;

            // 3. Generic Document title or no-composer Document refuses to guess.
            var genericDoc = SelectActiveDocument(new List<DocumentCandidate>
            {
                new DocumentCandidate { name = "ChatGPT", isOffscreen = false, isEnabled = true, hasNonEmptyRect = true, hasComposer = true }
            });
            if (!string.IsNullOrEmpty(genericDoc.activeTitle) || genericDoc.bindingSource != "generic_document_title")
            {
                return WriteError("rule_test_failed", "Generic document title should fail closed.");
            }
            checks++;

            // 4. Offscreen Document is ignored even if named cleanly.
            var offscreenTarget = SelectActiveDocument(new List<DocumentCandidate>
            {
                new DocumentCandidate { name = "Work Assistant", isOffscreen = true, isEnabled = true, hasNonEmptyRect = true, hasComposer = true },
                new DocumentCandidate { name = "OtherChat", isOffscreen = false, isEnabled = true, hasNonEmptyRect = true, hasComposer = true }
            });
            if (offscreenTarget.activeTitle != "OtherChat")
            {
                return WriteError("rule_test_failed", "Offscreen document leaked as active.");
            }
            checks++;

            // 5. Multiple conflicting composer-bearing Documents fail closed as ambiguous.
            var ambiguousDocs = SelectActiveDocument(new List<DocumentCandidate>
            {
                new DocumentCandidate { name = "Work Assistant", isOffscreen = false, isEnabled = true, hasNonEmptyRect = true, hasComposer = true },
                new DocumentCandidate { name = "OtherChat", isOffscreen = false, isEnabled = true, hasNonEmptyRect = true, hasComposer = true }
            });
            if (!ambiguousDocs.ambiguous || !string.IsNullOrEmpty(ambiguousDocs.activeTitle))
            {
                return WriteError("rule_test_failed", "Ambiguous documents did not fail closed.");
            }
            checks++;

            // 6. Desktop Dot message-row class inference distinguishes user self vs assistant replies.
            if (InferMessageRole("", "", "message-row self ") != "user" ||
                InferMessageRole("", "", "message-row grouped-previous ") != "assistant" ||
                InferMessageRole("", "", "message-row ") != "assistant" ||
                InferMessageRole("Work Assistant", "", "sidebar-item") != null)
            {
                return WriteError("rule_test_failed", "InferMessageRole message-row check failed.");
            }
            checks++;

            // 7. Win32 SendInput struct layout and newline-safe Shift+Enter encoding.
            int expectedSize = IntPtr.Size == 8 ? 40 : 28;
            if (NativeInput.InputStructSize() != expectedSize)
            {
                return WriteError("rule_test_failed", "Unexpected NativeInput INPUT struct size: " + NativeInput.InputStructSize());
            }
            var unicodeInputs = NativeInput.BuildUnicodeInputs("a\nb");
            if (unicodeInputs.Count != 8)
            {
                return WriteError("rule_test_failed", "Unexpected BuildUnicodeInputs event count: " + unicodeInputs.Count);
            }
            checks++;

            Console.WriteLine(Json.Serialize(new Dictionary<string, object>
            {
                { "ok", true },
                { "bridge", "ChatGptDotBridge" },
                { "checksPassed", checks }
            }));
            return 0;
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

        private static IntPtr SafeWindowHandle(AutomationElement el)
        {
            try { return new IntPtr(el.Current.NativeWindowHandle); }
            catch { return IntPtr.Zero; }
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

        private static string SafeClassName(AutomationElement el)
        {
            try { return el.Current.ClassName ?? ""; }
            catch { return ""; }
        }

        private static bool SafeOffscreen(AutomationElement el)
        {
            try { return el.Current.IsOffscreen; }
            catch { return true; }
        }

        private static bool SafeEnabled(AutomationElement el)
        {
            try { return el.Current.IsEnabled; }
            catch { return false; }
        }

        private static bool HasNonEmptyRect(AutomationElement el)
        {
            try
            {
                var r = el.Current.BoundingRectangle;
                return !double.IsNaN(r.Width) && !double.IsNaN(r.Height) &&
                    !double.IsInfinity(r.Width) && !double.IsInfinity(r.Height) &&
                    r.Width > 0 && r.Height > 0;
            }
            catch
            {
                return false;
            }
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
