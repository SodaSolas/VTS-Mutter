// 安装版的入口：在后台运行插件，托盘图标负责打开界面和退出。更新时它的副本充当更新助手，见 Update。
// 用 Windows 自带的 csc 编译，只能用 C# 5 的写法。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("VTS-Mutter")]
[assembly: AssemblyProduct("VTS-Mutter")]
[assembly: AssemblyVersion("VERSION.0")]

static class Tray
{
    static readonly string Port = Environment.GetEnvironmentVariable("PORT") ?? "8790";
    static readonly string Url = "http://localhost:" + Port;
    static readonly Queue<string> LastLines = new Queue<string>();
    static bool quitting;

    /// 语言跟着界面里选的走。还没有设置文件时看系统，规则和 lib/config.mjs 的 firstConfig 一样
    static string Pick(string root, string zh, string en)
    {
        try
        {
            string config = File.ReadAllText(Path.Combine(root, "data", "config.json"));
            return Regex.IsMatch(config, "\"lang\":\\s*\"en\"") ? en : zh;
        }
        catch (IOException) { return CultureInfo.CurrentCulture.Name.StartsWith("zh") ? zh : en; }
        catch (UnauthorizedAccessException) { return zh; }
    }

    static void OpenPage() { Process.Start(new ProcessStartInfo(Url) { UseShellExecute = true }); }

    static void Remember(object sender, DataReceivedEventArgs e)
    {
        if (string.IsNullOrEmpty(e.Data)) return;
        lock (LastLines)
        {
            LastLines.Enqueue(e.Data);
            if (LastLines.Count > 6) LastLines.Dequeue();
        }
    }

    // ---------- 更新助手 ----------
    // lib/install.mjs 把这个程序复制到临时目录，用 --update 安装包 安装目录 运行，然后插件自己退出。
    // 安装包会先删旧文件再放新的，中途失败不会还原，所以这里先备份。不管成败，最后都重新打开插件。

    static void Update(string setup, string app)
    {
        string backup = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "backup");
        bool done = false;
        if (WaitUntilClosed(app))
        {
            bool saved = false;
            try { CopyProgram(app, backup, false); saved = true; }
            catch (Exception) { } // 备份不了就不冒险装
            if (saved)
            {
                done = RunSetup(setup, app);
                if (!done)
                {
                    CopyProgram(backup, app, true);
                    foreach (var file in Directory.GetFiles(app, "is-*.tmp", SearchOption.AllDirectories)) // 安装程序被强行结束时留下的
                        try { File.Delete(file); } catch (Exception) { }
                }
            }
        }
        var next = new ProcessStartInfo(Path.Combine(app, "VTS-Mutter.exe"), "--quiet" + (done ? "" : " --update-failed"));
        next.WorkingDirectory = app;
        next.UseShellExecute = false;
        try { Process.Start(next); }
        catch (Exception err) { MessageBox.Show(Pick(app, "没能重新打开插件：", "Couldn't reopen the plugin: ") + err.Message + Pick(app, "\n请重新安装 VTS-Mutter。", "\nPlease reinstall VTS-Mutter."), "VTS-Mutter"); }
        try { Directory.Delete(backup, true); } catch (Exception) { } // 剩下的由插件下次启动时清
    }

    /// 等安装目录里的程序都退出：托盘、node 和抓声音的程序
    static bool WaitUntilClosed(string app)
    {
        string prefix = app.TrimEnd('\\') + "\\";
        for (int i = 0; i < 100; i++)
        {
            bool running = false;
            foreach (var name in new[] { "VTS-Mutter", "node", "capture-" })
                foreach (var p in Process.GetProcesses())
                    using (p)
                        try
                        {
                            if (p.ProcessName.StartsWith(name, StringComparison.OrdinalIgnoreCase)
                                && p.MainModule.FileName.StartsWith(prefix, StringComparison.OrdinalIgnoreCase)) running = true;
                        }
                        catch (Exception) { } // 刚好退出，或者是别人的进程
            if (!running) return true;
            Thread.Sleep(200);
        }
        return false;
    }

    static bool RunSetup(string setup, string app)
    {
        var info = new ProcessStartInfo(setup, "/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /RELAUNCH=1 \"/DIR=" + app.TrimEnd('\\') + "\"");
        info.UseShellExecute = false;
        try
        {
            using (var p = Process.Start(info)) { p.WaitForExit(); return p.ExitCode == 0; }
        }
        catch (Exception) { return false; }
    }

    /// 复制程序文件。data 里是设置和授权，安装包不会动，只带上抓声音的程序。
    /// lenient：还原时尽量多放回去，个别文件被占用（多半也没被改过）就跳过
    static void CopyProgram(string from, string to, bool lenient)
    {
        from = from.TrimEnd('\\');
        foreach (var file in Directory.GetFiles(from, "*", SearchOption.AllDirectories))
        {
            string name = file.Substring(from.Length + 1);
            if (name.StartsWith("data\\", StringComparison.OrdinalIgnoreCase)
                && !name.StartsWith("data\\capture-", StringComparison.OrdinalIgnoreCase)) continue;
            string target = Path.Combine(to, name);
            for (int tries = 0; ; tries++)
            {
                try
                {
                    Directory.CreateDirectory(Path.GetDirectoryName(target));
                    File.Copy(file, target, true);
                    break;
                }
                catch (Exception)
                {
                    if (tries < 5) { Thread.Sleep(200); continue; }
                    if (lenient) break;
                    throw;
                }
            }
        }
    }

    [STAThread]
    static void Main(string[] args)
    {
        if (args.Length == 3 && args[0] == "--update") { Update(args[1], args[2]); return; }
        bool first;
        using (new Mutex(true, "VTS-Mutter-" + Port, out first))
        {
            if (!first) { OpenPage(); return; } // 已经在运行，只打开界面
            Application.EnableVisualStyles();
            string root = AppDomain.CurrentDomain.BaseDirectory;
            bool quiet = Array.IndexOf(args, "--quiet") >= 0;
            bool failed = Array.IndexOf(args, "--update-failed") >= 0;
            var server = new Process();
            server.StartInfo = new ProcessStartInfo(Path.Combine(root, "node.exe"), "server.mjs --tray" + (quiet ? "" : " --open") + (failed ? " --update-failed" : ""))
            {
                WorkingDirectory = root, UseShellExecute = false, CreateNoWindow = true,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8,
            };
            server.EnableRaisingEvents = true;
            server.OutputDataReceived += Remember;
            server.ErrorDataReceived += Remember;

            var icon = new NotifyIcon { Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath), Text = "VTS-Mutter" };
            var menu = new ContextMenuStrip();
            var open = menu.Items.Add("", null, delegate { OpenPage(); });
            var quit = menu.Items.Add("", null, delegate { quitting = true; Application.Exit(); });
            Action name = delegate { open.Text = Pick(root, "打开界面", "Open"); quit.Text = Pick(root, "退出", "Quit"); };
            name();
            menu.Opening += delegate { name(); }; // 每次打开都重新看，界面里刚换的语言马上生效
            icon.ContextMenuStrip = menu;
            icon.DoubleClick += delegate { OpenPage(); };
            server.Exited += delegate { if (!quitting) Application.Exit(); };

            try { server.Start(); }
            catch (Exception err) { MessageBox.Show(Pick(root, "没能启动插件：", "Couldn't start the plugin: ") + err.Message, "VTS-Mutter"); return; }
            server.BeginOutputReadLine();
            server.BeginErrorReadLine();
            icon.Visible = true;

            // 安装和卸载程序用这个文件请插件退出，见 setup.iss 的 AskToQuit
            string flag = Path.Combine(root, "data", "quit");
            Action clear = delegate { try { File.Delete(flag); } catch (Exception) { } };
            clear();
            var watch = new System.Windows.Forms.Timer { Interval = 300 };
            watch.Tick += delegate { if (File.Exists(flag)) { clear(); quitting = true; Application.Exit(); } };
            watch.Start();
            Application.Run();
            watch.Stop();
            icon.Visible = false;

            if (!server.HasExited)
            {
                server.StandardInput.Close(); // 插件看到输入关闭就松开嘴、自己退出
                if (!server.WaitForExit(4000)) server.Kill();
            }
            else if (!quitting && server.ExitCode != 0)
            {
                server.WaitForExit();
                lock (LastLines) MessageBox.Show(string.Join("\n", LastLines.ToArray()), Pick(root, "VTS-Mutter 已退出", "VTS-Mutter has quit"));
            }
        }
    }
}
