// 安装版的入口：在后台运行插件，托盘图标负责打开界面和退出。
// 用 Windows 自带的 csc 编译，只能用 C# 5 的写法。
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Reflection;
using System.Text;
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

    [STAThread]
    static void Main(string[] args)
    {
        bool first;
        using (new Mutex(true, "VTS-Mutter-" + Port, out first))
        {
            if (!first) { OpenPage(); return; } // 已经在运行，只打开界面
            Application.EnableVisualStyles();
            string root = AppDomain.CurrentDomain.BaseDirectory;
            bool quiet = Array.IndexOf(args, "--quiet") >= 0;
            var server = new Process();
            server.StartInfo = new ProcessStartInfo(Path.Combine(root, "node.exe"), "server.mjs --tray" + (quiet ? "" : " --open"))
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
            menu.Items.Add("打开界面", null, delegate { OpenPage(); });
            menu.Items.Add("退出", null, delegate { quitting = true; Application.Exit(); });
            icon.ContextMenuStrip = menu;
            icon.DoubleClick += delegate { OpenPage(); };
            server.Exited += delegate { if (!quitting) Application.Exit(); };

            try { server.Start(); }
            catch (Exception err) { MessageBox.Show("没能启动插件：" + err.Message, "VTS-Mutter"); return; }
            server.BeginOutputReadLine();
            server.BeginErrorReadLine();
            icon.Visible = true;
            Application.Run();
            icon.Visible = false;

            if (!server.HasExited)
            {
                server.StandardInput.Close(); // 插件看到输入关闭就松开嘴、自己退出
                if (!server.WaitForExit(4000)) server.Kill();
            }
            else if (!quitting && server.ExitCode != 0)
            {
                server.WaitForExit();
                lock (LastLines) MessageBox.Show(string.Join("\n", LastLines.ToArray()), "VTS-Mutter 已退出");
            }
        }
    }
}
