// 抓声音的小程序，由 lib/capture.mjs 用 Windows 自带的 csc.exe 编译（只能用 C# 5 语法）。
//
//   capture list              列出有窗口或正在用声卡的应用、麦克风，输出一行 JSON
//   capture app <pid>         只抓这个进程和它的子进程（与 OBS 的“应用音频捕获”是同一个系统接口）
//   capture system            抓整台电脑的声音
//   capture mic [设备 id]     抓麦克风，不填用默认设备
//
// 抓到的声音写到标准输出：16000 Hz、双声道、32 位浮点。开始后在标准错误写一行 ready。
// 之后系统每报告一次声音断开，就写一行 gap <大约缺了几毫秒>，算不出缺多少时写 0。
// 标准输入关闭（父进程退出）时自动结束；目标应用退出时以代码 3 结束。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;

[ComImport, Guid("1CB9AD4C-DBFA-4c32-B178-C2F568A703B2"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioClient {
  [PreserveSig] int Initialize(int shareMode, uint flags, long duration, long period, ref WaveFormat format, IntPtr session);
  [PreserveSig] int GetBufferSize(out uint frames);
  [PreserveSig] int GetStreamLatency(out long latency);
  [PreserveSig] int GetCurrentPadding(out uint frames);
  [PreserveSig] int IsFormatSupported(int shareMode, ref WaveFormat format, out IntPtr closest);
  [PreserveSig] int GetMixFormat(out IntPtr format);
  [PreserveSig] int GetDevicePeriod(out long normal, out long minimum);
  [PreserveSig] int Start();
  [PreserveSig] int Stop();
  [PreserveSig] int Reset();
  [PreserveSig] int SetEventHandle(IntPtr handle);
  [PreserveSig] int GetService(ref Guid iid, [MarshalAs(UnmanagedType.IUnknown)] out object service);
}

[ComImport, Guid("C8ADBD64-E71E-48a0-A4DE-185C395CD317"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAudioCaptureClient {
  [PreserveSig] int GetBuffer(out IntPtr data, out uint frames, out uint flags, out ulong position, out ulong time);
  [PreserveSig] int ReleaseBuffer(uint frames);
  [PreserveSig] int GetNextPacketSize(out uint frames);
}

[ComImport, Guid("72A22D78-CDE4-431D-B8CC-843A71199B6D"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IActivateOperation {
  void GetActivateResult(out int result, [MarshalAs(UnmanagedType.IUnknown)] out object activated);
}

[ComImport, Guid("41D949AB-9862-444A-80F6-C261334DA5EB"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IActivateHandler { void ActivateCompleted(IActivateOperation operation); }

[ComImport, Guid("94ea2b94-e9cc-49e0-c0ff-ee64ca8f5b90"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IAgileObject { }

[ComImport, Guid("BCDE0395-E52F-467C-8E3D-C4579291692E")]
class DeviceEnumerator { }

[ComImport, Guid("A95664D2-9614-4F35-A746-DE8DB63617E6"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceEnumerator {
  [PreserveSig] int EnumAudioEndpoints(int flow, int stateMask, out IDeviceCollection devices);
  [PreserveSig] int GetDefaultAudioEndpoint(int flow, int role, out IDevice device);
  [PreserveSig] int GetDevice([MarshalAs(UnmanagedType.LPWStr)] string id, out IDevice device);
}

[ComImport, Guid("0BD7A1BE-7A1A-44DB-8397-CC5392387B5E"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDeviceCollection {
  void GetCount(out uint count);
  void Item(uint index, out IDevice device);
}

[ComImport, Guid("D666063F-1587-4E43-81F1-B948E807363F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IDevice {
  [PreserveSig] int Activate(ref Guid iid, int context, IntPtr parameters, [MarshalAs(UnmanagedType.IUnknown)] out object activated);
  void OpenPropertyStore(int access, out IPropertyStore store);
  void GetId([MarshalAs(UnmanagedType.LPWStr)] out string id);
}

[ComImport, Guid("886d8eeb-8cf2-4446-8d02-cdba1dbdcf99"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IPropertyStore {
  void GetCount(out uint count);
  void GetAt(uint index, out PropertyKey key);
  void GetValue(ref PropertyKey key, out PropVariant value);
}

[ComImport, Guid("77AA99A0-1BD6-484F-8BC7-2C654C9A9B6F"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessionManager {
  void GetAudioSessionControl(IntPtr a, uint b, out IntPtr c);
  void GetSimpleAudioVolume(IntPtr a, uint b, out IntPtr c);
  void GetSessionEnumerator(out ISessionEnumerator sessions);
}

[ComImport, Guid("E2F5BB11-0570-40CA-ACDD-3AA01277DEE8"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessionEnumerator {
  void GetCount(out int count);
  void GetSession(int index, [MarshalAs(UnmanagedType.IUnknown)] out object session);
}

[ComImport, Guid("bfb7ff88-7239-4fc9-8fa2-07c950be9c6d"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface ISessionControl {
  void GetState(out int state);
  void GetDisplayName(out IntPtr a);
  void SetDisplayName(IntPtr a, IntPtr b);
  void GetIconPath(out IntPtr a);
  void SetIconPath(IntPtr a, IntPtr b);
  void GetGroupingParam(out Guid a);
  void SetGroupingParam(IntPtr a, IntPtr b);
  void RegisterNotification(IntPtr a);
  void UnregisterNotification(IntPtr a);
  void GetSessionIdentifier(out IntPtr a);
  void GetSessionInstanceIdentifier(out IntPtr a);
  [PreserveSig] int GetProcessId(out uint pid);
}

[ComImport, Guid("C02216F6-8C67-4B5B-9D00-D008E73E0064"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
interface IMeter { void GetPeakValue(out float peak); }

[StructLayout(LayoutKind.Sequential, Pack = 2)]
struct WaveFormat {
  public ushort Tag, Channels;
  public uint Rate, BytesPerSecond;
  public ushort BlockAlign, Bits, Extra;
}

[StructLayout(LayoutKind.Sequential)]
struct PropertyKey { public Guid Id; public int Pid; }

[StructLayout(LayoutKind.Explicit, Size = 24)]
struct PropVariant {
  [FieldOffset(0)] public ushort Type;
  [FieldOffset(8)] public uint BlobSize;
  [FieldOffset(8)] public IntPtr Pointer;
  [FieldOffset(16)] public IntPtr BlobData;
}

[StructLayout(LayoutKind.Sequential)]
struct LoopbackParams { public int Type; public uint Pid; public int Mode; }

[StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
struct ProcessEntry {
  public uint Size, Usage, Pid;
  public IntPtr Heap;
  public uint Module, Threads, Parent;
  public int Priority;
  public uint Flags;
  [MarshalAs(UnmanagedType.ByValTStr, SizeConst = 260)] public string Exe;
}

class ActivateHandler : IActivateHandler, IAgileObject {
  public readonly ManualResetEvent Done = new ManualResetEvent(false);
  public void ActivateCompleted(IActivateOperation operation) { Done.Set(); }
}

class App { public uint Pid; public string Exe = "", Name = "", Title = ""; public bool HasSession; public float Peak; }

static class Program {
  const int Rate = 16000, FrameBytes = 8;
  const uint Loopback = 0x00020000, EventDriven = 0x00040000, Convert = 0x80000000, ConvertQuality = 0x08000000;
  static Guid clientId = typeof(IAudioClient).GUID, captureId = typeof(IAudioCaptureClient).GUID, managerId = typeof(ISessionManager).GUID;

  [DllImport("Mmdevapi.dll", ExactSpelling = true, PreserveSig = false)]
  static extern void ActivateAudioInterfaceAsync([MarshalAs(UnmanagedType.LPWStr)] string path, ref Guid iid, ref PropVariant parameters, IActivateHandler handler, out IActivateOperation operation);
  [DllImport("ole32.dll")] static extern int PropVariantClear(ref PropVariant v);

  delegate bool WindowCallback(IntPtr window, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumWindows(WindowCallback callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool EnumChildWindows(IntPtr parent, WindowCallback callback, IntPtr data);
  [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
  [DllImport("user32.dll")] static extern IntPtr GetWindow(IntPtr window, uint command);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] static extern int GetWindowText(IntPtr window, StringBuilder text, int size);
  [DllImport("user32.dll")] static extern int GetWindowLong(IntPtr window, int index);
  [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window, out uint pid);
  [DllImport("dwmapi.dll")] static extern int DwmGetWindowAttribute(IntPtr window, int attribute, out int value, int size);
  [DllImport("kernel32.dll")] static extern IntPtr CreateToolhelp32Snapshot(uint flags, uint pid);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32FirstW(IntPtr snapshot, ref ProcessEntry entry);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool Process32NextW(IntPtr snapshot, ref ProcessEntry entry);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
  [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access, bool inherit, uint pid);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr handle, uint ms);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode)] static extern bool QueryFullProcessImageNameW(IntPtr process, uint flags, StringBuilder path, ref uint size);

  static void Check(int hr) { if (hr < 0) Marshal.ThrowExceptionForHR(hr); }

  [MTAThread]
  static int Main(string[] args) {
    try {
      string command = args.Length > 0 ? args[0] : "";
      if (command == "list") { List(); return 0; }
      IAudioClient client;
      uint watch = 0;
      if (command == "app") { watch = uint.Parse(args[1], CultureInfo.InvariantCulture); client = OpenLoopback(watch, 0); }
      else if (command == "system") client = OpenLoopback((uint)Process.GetCurrentProcess().Id, 1);
      else if (command == "mic") client = OpenMicrophone(args.Length > 1 ? args[1] : null);
      else { Console.Error.WriteLine("error unknown command"); return 2; }
      return Pump(client, command != "mic", watch);
    } catch (Exception e) {
      Console.Error.WriteLine("error 0x" + Marshal.GetHRForException(e).ToString("X8") + " " + e.Message.Replace('\r', ' ').Replace('\n', ' '));
      return 1;
    }
  }

  // ---- 抓声音 ----
  static IAudioClient OpenLoopback(uint pid, int mode) {
    LoopbackParams p = new LoopbackParams { Type = 1, Pid = pid, Mode = mode };
    IntPtr memory = Marshal.AllocHGlobal(Marshal.SizeOf(p));
    Marshal.StructureToPtr(p, memory, false);
    PropVariant variant = new PropVariant { Type = 65 };
    variant.BlobSize = (uint)Marshal.SizeOf(p);
    variant.BlobData = memory;
    ActivateHandler handler = new ActivateHandler();
    IActivateOperation operation;
    ActivateAudioInterfaceAsync("VAD\\Process_Loopback", ref clientId, ref variant, handler, out operation);
    if (!handler.Done.WaitOne(5000)) throw new TimeoutException("activation timed out");
    int hr; object activated;
    operation.GetActivateResult(out hr, out activated);
    Marshal.FreeHGlobal(memory);
    Check(hr);
    return (IAudioClient)activated;
  }

  static IAudioClient OpenMicrophone(string id) {
    IDeviceEnumerator devices = (IDeviceEnumerator)new DeviceEnumerator();
    IDevice device;
    Check(string.IsNullOrEmpty(id) ? devices.GetDefaultAudioEndpoint(1, 0, out device) : devices.GetDevice(id, out device));
    object activated;
    Check(device.Activate(ref clientId, 23, IntPtr.Zero, out activated));
    return (IAudioClient)activated;
  }

  static int Pump(IAudioClient client, bool loopback, uint watch) {
    WaveFormat format = new WaveFormat { Tag = 3, Channels = 2, Rate = Rate, BytesPerSecond = Rate * FrameBytes, BlockAlign = FrameBytes, Bits = 32 };
    uint flags = EventDriven | Convert | ConvertQuality | (loopback ? Loopback : 0);
    Check(client.Initialize(0, flags, 200000, 0, ref format, IntPtr.Zero));
    AutoResetEvent ready = new AutoResetEvent(false);
    Check(client.SetEventHandle(ready.SafeWaitHandle.DangerousGetHandle()));
    object service;
    Check(client.GetService(ref captureId, out service));
    IAudioCaptureClient capture = (IAudioCaptureClient)service;

    Thread parent = new Thread(delegate() { while (Console.In.Read() >= 0) { } Environment.Exit(0); });
    parent.IsBackground = true;
    parent.Start();

    IntPtr target = watch == 0 ? IntPtr.Zero : OpenProcess(0x00100000, false, watch);
    Stream output = Console.OpenStandardOutput();
    byte[] buffer = new byte[Rate * FrameBytes];
    Check(client.Start());
    Console.Error.WriteLine("ready");
    bool first = true;  // 刚开始的第一包总是带着断开标记，不算
    bool marked = false; // 上一包有断开标记，但还不知道缺了多少
    ulong expected = 0; // 声音没断的话，下一包该从什么时候开始，单位 100 纳秒
    while (true) {
      ready.WaitOne(200);
      if (target != IntPtr.Zero && WaitForSingleObject(target, 0) == 0) return 3;
      uint packet;
      Check(capture.GetNextPacketSize(out packet));
      while (packet > 0) {
        IntPtr data; uint frames, state; ulong position, time;
        Check(capture.GetBuffer(out data, out frames, out state, out position, out time));
        int bytes = (int)frames * FrameBytes;
        if (buffer.Length < bytes) buffer = new byte[bytes];
        if ((state & 2) != 0) Array.Clear(buffer, 0, bytes); else Marshal.Copy(data, buffer, 0, bytes);
        Check(capture.ReleaseBuffer(frames));
        output.Write(buffer, 0, bytes);
        bool timed = (state & 4) == 0 && time != 0;
        ulong lost = timed && expected != 0 && time > expected ? (time - expected + 5000) / 10000 : 0;
        // 抓应用和全机声音时系统从不标记断开，只能看时间有没有跳；麦克风的时间会抖，以标记为准
        bool broken = !first && ((state & 1) != 0 || (loopback && lost >= 5));
        // 断一次常常连着标记两包，后一包才看得出缺多少，合成一次报告
        if (broken && lost > 0) Console.Error.WriteLine("gap " + lost.ToString(CultureInfo.InvariantCulture));
        else if (marked) Console.Error.WriteLine("gap 0");
        marked = broken && lost == 0;
        first = false;
        expected = timed ? time + (ulong)frames * 10000000 / Rate : 0;
        Check(capture.GetNextPacketSize(out packet));
      }
      output.Flush();
    }
  }

  // ---- 列出可选的来源 ----
  static void List() {
    Dictionary<uint, uint> parents = new Dictionary<uint, uint>();
    Dictionary<uint, string> names = new Dictionary<uint, string>();
    IntPtr snapshot = CreateToolhelp32Snapshot(2, 0);
    ProcessEntry entry = new ProcessEntry();
    entry.Size = (uint)Marshal.SizeOf(entry);
    for (bool ok = Process32FirstW(snapshot, ref entry); ok; ok = Process32NextW(snapshot, ref entry)) {
      parents[entry.Pid] = entry.Parent;
      names[entry.Pid] = entry.Exe;
    }
    CloseHandle(snapshot);

    Dictionary<uint, App> apps = new Dictionary<uint, App>();
    uint self = (uint)Process.GetCurrentProcess().Id;
    // EnumWindows 从最前面的窗口开始，所以每个进程留下的是它最靠前的窗口标题
    EnumWindows(delegate(IntPtr window, IntPtr data) {
      if (!IsWindowVisible(window) || GetWindow(window, 4) != IntPtr.Zero) return true;
      if ((GetWindowLong(window, -20) & 0x80) != 0) return true; // 工具窗口
      int cloaked;
      if (DwmGetWindowAttribute(window, 14, out cloaked, 4) == 0 && cloaked != 0) return true;
      StringBuilder title = new StringBuilder(512);
      if (GetWindowText(window, title, title.Capacity) == 0) return true;
      uint pid;
      GetWindowThreadProcessId(window, out pid);
      string exe;
      if (!names.TryGetValue(pid, out exe)) return true;
      // 商店应用的窗口外框属于 ApplicationFrameHost，真正的进程在子窗口里
      if (Same(exe, "ApplicationFrameHost.exe")) {
        uint host = pid, inner = 0;
        EnumChildWindows(window, delegate(IntPtr child, IntPtr d) {
          uint p; GetWindowThreadProcessId(child, out p);
          if (p != host) { inner = p; return false; }
          return true;
        }, IntPtr.Zero);
        if (inner == 0 || !names.TryGetValue(inner, out exe)) return true;
        pid = inner;
      }
      if (Same(exe, "explorer.exe") || pid == self || apps.ContainsKey(pid)) return true;
      apps[pid] = new App { Pid = pid, Exe = exe, Title = title.ToString() };
      return true;
    }, IntPtr.Zero);

    IDeviceEnumerator devices = (IDeviceEnumerator)new DeviceEnumerator();
    try { Sessions(devices, apps, parents, names); } catch (COMException) { } // 没有声卡时照样列出窗口

    StringBuilder json = new StringBuilder("{\"apps\":[");
    bool first = true;
    foreach (App app in apps.Values) {
      app.Name = Describe(app.Pid, app.Exe);
      if (!first) json.Append(',');
      first = false;
      json.Append("{\"pid\":").Append(app.Pid).Append(",\"exe\":").Append(Quote(app.Exe)).Append(",\"name\":").Append(Quote(app.Name))
        .Append(",\"title\":").Append(Quote(app.Title)).Append(",\"audio\":").Append(app.HasSession ? "true" : "false")
        .Append(",\"peak\":").Append(app.Peak.ToString("0.0000", CultureInfo.InvariantCulture)).Append('}');
    }
    json.Append("],\"mics\":[");
    Microphones(devices, json);
    json.Append("]}\n");
    byte[] bytes = new UTF8Encoding(false).GetBytes(json.ToString());
    using (Stream output = Console.OpenStandardOutput()) output.Write(bytes, 0, bytes.Length);
  }

  static void Sessions(IDeviceEnumerator devices, Dictionary<uint, App> apps, Dictionary<uint, uint> parents, Dictionary<uint, string> names) {
    IDeviceCollection outputs;
    Check(devices.EnumAudioEndpoints(0, 1, out outputs));
    uint count; outputs.GetCount(out count);
    for (uint i = 0; i < count; i++) {
      IDevice device; outputs.Item(i, out device);
      object activated;
      if (device.Activate(ref managerId, 23, IntPtr.Zero, out activated) < 0) continue;
      ISessionEnumerator sessions; ((ISessionManager)activated).GetSessionEnumerator(out sessions);
      int total; sessions.GetCount(out total);
      for (int k = 0; k < total; k++) {
        object session; sessions.GetSession(k, out session);
        uint pid; ((ISessionControl)session).GetProcessId(out pid);
        if (pid == 0 || !names.ContainsKey(pid)) continue;
        int state; ((ISessionControl)session).GetState(out state);
        float peak = 0;
        IMeter meter = session as IMeter;
        if (meter != null && state == 1) meter.GetPeakValue(out peak);
        App app = Owner(pid, apps, parents, names);
        app.HasSession = true;
        app.Peak = Math.Max(app.Peak, peak);
      }
    }
  }

  // 浏览器等应用由子进程出声，沿父进程往上找到有窗口的那个
  static App Owner(uint pid, Dictionary<uint, App> apps, Dictionary<uint, uint> parents, Dictionary<uint, string> names) {
    uint at = pid;
    for (int depth = 0; depth < 8; depth++) {
      App found;
      if (apps.TryGetValue(at, out found)) return found;
      uint up; string exe;
      if (!parents.TryGetValue(at, out up) || !names.TryGetValue(up, out exe) || Same(exe, "explorer.exe")) break;
      at = up;
    }
    App app = new App { Pid = pid, Exe = names[pid] };
    apps[pid] = app;
    return app;
  }

  static void Microphones(IDeviceEnumerator devices, StringBuilder json) {
    IDeviceCollection inputs;
    if (devices.EnumAudioEndpoints(1, 1, out inputs) < 0) return;
    string preferred = "";
    IDevice device;
    if (devices.GetDefaultAudioEndpoint(1, 0, out device) >= 0) device.GetId(out preferred);
    uint count; inputs.GetCount(out count);
    for (uint i = 0; i < count; i++) {
      inputs.Item(i, out device);
      string id; device.GetId(out id);
      IPropertyStore store; device.OpenPropertyStore(0, out store);
      PropertyKey key = new PropertyKey { Id = new Guid("a45c254e-df1c-4efd-8020-67d146a850e0"), Pid = 14 };
      PropVariant value; store.GetValue(ref key, out value);
      string name = value.Type == 31 ? Marshal.PtrToStringUni(value.Pointer) : id;
      PropVariantClear(ref value);
      if (i > 0) json.Append(',');
      json.Append("{\"id\":").Append(Quote(id)).Append(",\"name\":").Append(Quote(name))
        .Append(",\"preferred\":").Append(id == preferred ? "true" : "false").Append('}');
    }
  }

  static string Describe(uint pid, string exe) {
    string fallback = Path.GetFileNameWithoutExtension(exe);
    IntPtr process = OpenProcess(0x1000, false, pid);
    if (process == IntPtr.Zero) return fallback;
    try {
      StringBuilder path = new StringBuilder(1024);
      uint size = (uint)path.Capacity;
      if (!QueryFullProcessImageNameW(process, 0, path, ref size)) return fallback;
      string text = FileVersionInfo.GetVersionInfo(path.ToString()).FileDescription;
      return string.IsNullOrWhiteSpace(text) ? fallback : text.Trim();
    } catch (Exception) { return fallback; } finally { CloseHandle(process); }
  }

  static bool Same(string a, string b) { return string.Equals(a, b, StringComparison.OrdinalIgnoreCase); }

  static string Quote(string s) {
    StringBuilder b = new StringBuilder("\"");
    foreach (char c in s) {
      if (c == '"' || c == '\\') b.Append('\\').Append(c);
      else if (c < 32 || char.IsSurrogate(c)) b.Append("\\u").Append(((int)c).ToString("x4"));
      else b.Append(c);
    }
    return b.Append('"').ToString();
  }
}
