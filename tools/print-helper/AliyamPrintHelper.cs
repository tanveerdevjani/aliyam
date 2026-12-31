// ALIYAM Print Helper: a small tray program for the billing PC.
// The POS (website or desktop app) hands slips to it on 127.0.0.1, and it prints them without any
// dialog on a Windows printer (USB or shared) or a network printer (port 9100). Slips wait on disk
// while the printer is off, unplugged or out of paper.
//
// Build: tools\print-helper\build.ps1 (uses the C# compiler that ships with Windows, so C# 5 only).

using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Printing;
using System.Drawing.Text;
using System.IO;
using System.Linq;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("ALIYAM Print Helper")]
[assembly: AssemblyProduct("ALIYAM POS")]
[assembly: AssemblyCompany("ALIYAM Tech")]
[assembly: AssemblyVersion("1.0.0.0")]
[assembly: AssemblyFileVersion("1.0.0.0")]

public class PrintJob
{
    public string id { get; set; }
    public string title { get; set; }
    /// <summary>WINDOWS or LAN</summary>
    public string type { get; set; }
    public string printerName { get; set; }
    public string host { get; set; }
    public int port { get; set; }
    public string text { get; set; }
    public int cols { get; set; }
    public int paperMm { get; set; }
    public bool cut { get; set; }
    public bool drawer { get; set; }

    // Kept by the helper
    public long seq { get; set; }
    public bool spooled { get; set; }
    public string problem { get; set; }

    public string PrinterKey()
    {
        return type == "LAN" ? "LAN:" + host + ":" + port : "WIN:" + printerName;
    }

    public string DocName()
    {
        return "ALIYAM " + id;
    }
}

public static class Program
{
    public const string Version = "1.0.0";
    const string ExeName = "AliyamPrintHelper";
    static int port = 17391;
    static string dataDir;

    [STAThread]
    public static int Main(string[] args)
    {
        dataDir = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AliyamPrint");
        bool quiet = args.Contains("--quiet");
        bool portable = args.Contains("--portable");
        for (int i = 0; i < args.Length - 1; i++)
        {
            if (args[i] == "--port") port = int.Parse(args[i + 1]);
            if (args[i] == "--data") dataDir = args[i + 1];
            if (args[i] == "--render") return RenderToPng(args[i + 1], args[i + 2], int.Parse(args[i + 3]));
        }
        Directory.CreateDirectory(dataDir);

        string self = Assembly.GetExecutingAssembly().Location;
        string installed = Path.Combine(dataDir, ExeName + ".exe");
        if (!portable && !string.Equals(self, installed, StringComparison.OrdinalIgnoreCase))
        {
            try
            {
                Install(self, installed);
                if (!quiet)
                    MessageBox.Show("The print helper is installed and running. It starts by itself with Windows.\n\nGo back to the POS, open Settings and choose your printer.", "ALIYAM Print Helper");
                return 0;
            }
            catch (Exception ex)
            {
                if (!quiet) MessageBox.Show("Could not install the print helper: " + ex.Message, "ALIYAM Print Helper");
                return 1;
            }
        }

        bool first;
        using (new Mutex(true, "AliyamPrintHelper_" + port, out first))
        {
            if (!first) return 0;
            PrintQueue queue = new PrintQueue(dataDir);
            queue.Start();
            HttpApi api = new HttpApi(port, queue, dataDir);
            try { api.Start(); }
            catch (Exception ex)
            {
                if (!quiet) MessageBox.Show("The print helper could not start: " + ex.Message, "ALIYAM Print Helper");
                return 1;
            }
            Application.Run(new Tray(queue));
        }
        return 0;
    }

    static void Install(string self, string target)
    {
        bool same = File.Exists(target) && File.ReadAllBytes(target).SequenceEqual(File.ReadAllBytes(self));
        if (!same)
        {
            int me = Process.GetCurrentProcess().Id;
            foreach (Process p in Process.GetProcessesByName(ExeName))
            {
                if (p.Id == me) continue;
                try { p.Kill(); p.WaitForExit(5000); } catch { }
            }
            File.Copy(self, target, true);
        }
        using (RegistryKey run = Registry.CurrentUser.CreateSubKey(@"Software\Microsoft\Windows\CurrentVersion\Run"))
            run.SetValue(ExeName, "\"" + target + "\" --quiet");
        // Exits by itself when a copy is already running
        Process.Start(new ProcessStartInfo(target, "--quiet") { UseShellExecute = false });
    }

    static int RenderToPng(string textFile, string pngFile, int cols)
    {
        using (Bitmap bmp = SlipRenderer.ToBitmap(File.ReadAllText(textFile, Encoding.UTF8), cols, 576))
            bmp.Save(pngFile, System.Drawing.Imaging.ImageFormat.Png);
        return 0;
    }
}

/// <summary>Small icon near the clock, so the owner can see that printing is alive.</summary>
public class Tray : ApplicationContext
{
    readonly NotifyIcon icon;

    public Tray(PrintQueue queue)
    {
        ContextMenu menu = new ContextMenu();
        MenuItem info = new MenuItem("") { Enabled = false };
        menu.MenuItems.Add(info);
        menu.MenuItems.Add(new MenuItem("Stop print helper", delegate { icon.Visible = false; Application.Exit(); }));
        menu.Popup += delegate { info.Text = queue.Snapshot().Count + " slip(s) waiting"; };
        icon = new NotifyIcon { Icon = SystemIcons.Application, Text = "ALIYAM Print Helper", ContextMenu = menu, Visible = true };
    }
}

/// <summary>Draws a fixed-width slip so that exactly `cols` characters fill the paper width.</summary>
public static class SlipRenderer
{
    static readonly StringFormat Format = CreateFormat();

    static StringFormat CreateFormat()
    {
        StringFormat f = new StringFormat(StringFormat.GenericTypographic);
        f.FormatFlags |= StringFormatFlags.MeasureTrailingSpaces | StringFormatFlags.NoWrap | StringFormatFlags.NoClip;
        return f;
    }

    public static string[] Lines(string text)
    {
        return text.Replace("\r", "").TrimEnd('\n').Split('\n');
    }

    /// <summary>Font in the drawing units of `g`, sized to the paper.</summary>
    public static Font FitFont(Graphics g, int cols, float width)
    {
        using (Font probe = new Font("Consolas", 100f, FontStyle.Bold, GraphicsUnit.World))
        {
            float per100 = g.MeasureString(new string('0', 50), probe, PointF.Empty, Format).Width / 50f;
            return new Font("Consolas", 100f * (width / cols) / per100, FontStyle.Bold, GraphicsUnit.World);
        }
    }

    public static float LineHeight(Font f)
    {
        return f.Size * 1.22f;
    }

    public static void Draw(Graphics g, Font font, IList<string> lines, int from, int count)
    {
        float lh = LineHeight(font);
        for (int i = 0; i < count; i++)
            g.DrawString(lines[from + i], font, Brushes.Black, 0f, i * lh, Format);
    }

    public static Bitmap ToBitmap(string text, int cols, int widthPx)
    {
        string[] lines = Lines(text);
        using (Bitmap probe = new Bitmap(1, 1))
        using (Graphics pg = Graphics.FromImage(probe))
        using (Font font = FitFont(pg, cols, widthPx))
        {
            Bitmap bmp = new Bitmap(widthPx, (int)Math.Ceiling(lines.Length * LineHeight(font)) + 4);
            using (Graphics g = Graphics.FromImage(bmp))
            {
                g.Clear(Color.White);
                g.TextRenderingHint = TextRenderingHint.SingleBitPerPixelGridFit;
                Draw(g, font, lines, 0, lines.Length);
            }
            return bmp;
        }
    }
}

public class PrintQueue
{
    readonly object gate = new object();
    readonly List<PrintJob> jobs = new List<PrintJob>();
    readonly HashSet<string> busy = new HashSet<string>();
    readonly List<string> finished = new List<string>();
    readonly string queueDir;
    readonly string finishedFile;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 20000000 };
    long nextSeq = 1;

    public PrintQueue(string dataDir)
    {
        queueDir = Path.Combine(dataDir, "queue");
        finishedFile = Path.Combine(dataDir, "finished.txt");
        Directory.CreateDirectory(queueDir);
        if (File.Exists(finishedFile)) finished.AddRange(File.ReadAllLines(finishedFile));
        foreach (string f in Directory.GetFiles(queueDir, "*.json").OrderBy(x => x))
        {
            try
            {
                PrintJob j = json.Deserialize<PrintJob>(File.ReadAllText(f, Encoding.UTF8));
                jobs.Add(j);
                nextSeq = Math.Max(nextSeq, j.seq + 1);
            }
            catch { try { File.Move(f, f + ".bad"); } catch { } }
        }
    }

    public void Start()
    {
        Thread t = new Thread(Loop) { IsBackground = true };
        t.Start();
    }

    public List<PrintJob> Snapshot()
    {
        lock (gate) return jobs.ToList();
    }

    /// <summary>Saves the slip to disk before answering. The same id is never printed twice.</summary>
    public void Add(PrintJob j)
    {
        lock (gate)
        {
            if (finished.Contains(j.id) || jobs.Any(x => x.id == j.id)) return;
            j.seq = nextSeq++;
            j.spooled = false;
            j.problem = null;
            Save(j);
            jobs.Add(j);
        }
    }

    public void Cancel(string id)
    {
        PrintJob j;
        lock (gate) j = jobs.FirstOrDefault(x => x.id == id);
        if (j == null) return;
        if (j.spooled) WinSpool.ControlJob(j.printerName, j.DocName(), WinSpool.JOB_CONTROL_DELETE);
        Finish(j);
    }

    string FileOf(PrintJob j)
    {
        return Path.Combine(queueDir, j.seq.ToString("D12") + ".json");
    }

    void Save(PrintJob j)
    {
        string tmp = FileOf(j) + ".tmp";
        File.WriteAllText(tmp, json.Serialize(j), Encoding.UTF8);
        if (File.Exists(FileOf(j))) File.Delete(FileOf(j));
        File.Move(tmp, FileOf(j));
    }

    void Finish(PrintJob j)
    {
        lock (gate)
        {
            if (!jobs.Remove(j)) return;
            finished.Add(j.id);
            if (finished.Count > 1000) finished.RemoveRange(0, finished.Count - 1000);
            try { File.WriteAllLines(finishedFile, finished); } catch { }
            try { File.Delete(FileOf(j)); } catch { }
        }
    }

    // One worker per printer, so a kitchen printer that is off never holds up the bills.
    void Loop()
    {
        while (true)
        {
            List<PrintJob> next;
            lock (gate)
            {
                next = jobs.GroupBy(x => x.PrinterKey()).Where(g => !busy.Contains(g.Key)).Select(g => g.First()).ToList();
                foreach (PrintJob j in next) busy.Add(j.PrinterKey());
            }
            foreach (PrintJob job in next)
            {
                PrintJob j = job;
                Thread t = new Thread(delegate()
                {
                    bool printed = false;
                    try { printed = Work(j); }
                    catch (Exception ex) { j.problem = ex.Message; }
                    if (printed) Finish(j);
                    else Thread.Sleep(2000);
                    lock (gate) busy.Remove(j.PrinterKey());
                }) { IsBackground = true };
                t.Start();
            }
            Thread.Sleep(150);
        }
    }

    /// <summary>True when the slip is on paper; false to try again shortly.</summary>
    bool Work(PrintJob j)
    {
        if (j.type == "LAN")
        {
            LanPrinter.Print(j);
            return true;
        }

        if (!j.spooled)
        {
            j.problem = WinSpool.Problem(j.printerName);
            if (j.problem != null) return false;
            WindowsPrinter.Print(j);
            lock (gate)
            {
                j.spooled = true;
                if (jobs.Contains(j)) Save(j);
            }
        }

        // Windows has the slip now and keeps it if the printer goes away. Wait until it has left.
        DateTime lastRestart = DateTime.Now;
        for (int i = 0; i < 20; i++)
        {
            uint? status = WinSpool.JobStatus(j.printerName, j.DocName());
            if (status == null)
            {
                byte[] extra = EscPos.After(j.cut, j.drawer);
                if (extra.Length > 0) WinSpool.SendRaw(j.printerName, "ALIYAM cut", extra);
                return true;
            }
            string problem = WinSpool.Problem(j.printerName);
            bool failed = (status.Value & (WinSpool.JOB_STATUS_ERROR | WinSpool.JOB_STATUS_BLOCKED)) != 0;
            j.problem = problem ?? (failed ? "Windows reports an error for this slip" : null);
            if (failed && problem == null && (DateTime.Now - lastRestart).TotalSeconds > 8)
            {
                WinSpool.ControlJob(j.printerName, j.DocName(), WinSpool.JOB_CONTROL_RESTART);
                lastRestart = DateTime.Now;
            }
            Thread.Sleep(500);
        }
        if (j.problem == null) j.problem = "Waiting for the printer";
        return false;
    }
}

public static class EscPos
{
    /// <summary>Cut and cash drawer commands, sent after the slip.</summary>
    public static byte[] After(bool cut, bool drawer)
    {
        List<byte> b = new List<byte>();
        if (cut) b.AddRange(new byte[] { 0x1d, 0x56, 0x42, 0x00 });
        if (drawer) b.AddRange(new byte[] { 0x1b, 0x70, 0x00, 0x19, 0xfa });
        return b.ToArray();
    }

    /// <summary>The slip as an image, so the rupee sign, Hindi names and every size print the same.</summary>
    public static byte[] Raster(Bitmap bmp)
    {
        MemoryStream ms = new MemoryStream();
        ms.Write(new byte[] { 0x1b, 0x40 }, 0, 2);
        int rowBytes = bmp.Width / 8;
        const int Band = 128;
        for (int top = 0; top < bmp.Height; top += Band)
        {
            int h = Math.Min(Band, bmp.Height - top);
            byte[] band = new byte[rowBytes * h];
            for (int y = 0; y < h; y++)
                for (int x = 0; x < rowBytes * 8; x++)
                    if (bmp.GetPixel(x, top + y).GetBrightness() < 0.5f)
                        band[y * rowBytes + x / 8] |= (byte)(0x80 >> (x % 8));
            ms.Write(new byte[] { 0x1d, 0x76, 0x30, 0, (byte)rowBytes, 0, (byte)h, 0 }, 0, 8);
            ms.Write(band, 0, band.Length);
        }
        ms.Write(new byte[] { 0x1b, 0x64, 0x02 }, 0, 3);
        return ms.ToArray();
    }
}

public static class LanPrinter
{
    public static void Print(PrintJob j)
    {
        byte[] data;
        using (Bitmap bmp = SlipRenderer.ToBitmap(j.text, j.cols, j.paperMm == 58 ? 384 : 576))
            data = EscPos.Raster(bmp).Concat(EscPos.After(j.cut, j.drawer)).ToArray();

        using (TcpClient c = new TcpClient())
        {
            IAsyncResult r = c.BeginConnect(j.host, j.port, null, null);
            if (!r.AsyncWaitHandle.WaitOne(4000) || !c.Connected)
                throw new Exception("Printer " + j.host + " is not reachable");
            c.EndConnect(r);
            c.SendTimeout = 15000;
            NetworkStream s = c.GetStream();

            // Ask for paper and cover state. Printers that do not answer are simply printed to.
            s.Write(new byte[] { 0x10, 0x04, 0x02 }, 0, 3);
            s.ReadTimeout = 700;
            int state = -1;
            try { state = s.ReadByte(); } catch (IOException) { }
            if (state >= 0 && (state & 0x93) == 0x12)
            {
                if ((state & 0x20) != 0) throw new Exception("Out of paper");
                if ((state & 0x04) != 0) throw new Exception("Printer cover is open");
                if ((state & 0x40) != 0) throw new Exception("Printer reports an error");
            }

            s.Write(data, 0, data.Length);
            s.Flush();
            c.Client.Shutdown(SocketShutdown.Send);
            try { while (s.ReadByte() >= 0) { } } catch (IOException) { }
        }
    }
}

public static class WindowsPrinter
{
    public static void Print(PrintJob j)
    {
        string[] lines = SlipRenderer.Lines(j.text);
        using (PrintDocument doc = new PrintDocument())
        {
            doc.PrinterSettings.PrinterName = j.printerName;
            if (!doc.PrinterSettings.IsValid) throw new Exception("Printer \"" + j.printerName + "\" is not installed on this PC");
            doc.DocumentName = j.DocName();
            doc.PrintController = new StandardPrintController(); // no "Printing..." window
            doc.OriginAtMargins = false;

            // Only used to check the output on a PC without a receipt printer
            string testDir = Environment.GetEnvironmentVariable("ALIYAM_PRINT_TO_DIR");
            if (!string.IsNullOrEmpty(testDir))
            {
                doc.PrinterSettings.PrintToFile = true;
                doc.PrinterSettings.PrintFileName = Path.Combine(testDir, j.id + ".pdf");
            }

            // Sizes here are in 1/100 inch
            float wanted = (j.paperMm == 58 ? 48f : 72f) / 25.4f * 100f;
            PageSettings page = doc.DefaultPageSettings;
            float printable = page.PrintableArea.Width;
            float width = printable > 50 ? Math.Min(wanted, printable) : wanted;
            if (page.PaperSize.Width < 400)
            {
                // Receipt roll: make the page as long as the slip so no blank paper comes out
                using (Graphics g = doc.PrinterSettings.CreateMeasurementGraphics())
                using (Font f = SlipRenderer.FitFont(g, j.cols, width))
                {
                    int length = (int)Math.Ceiling(lines.Length * SlipRenderer.LineHeight(f)) + 40;
                    page.PaperSize = new PaperSize("Slip", page.PaperSize.Width, Math.Max(120, length));
                }
            }

            int next = 0;
            doc.PrintPage += delegate(object sender, PrintPageEventArgs e)
            {
                using (Font font = SlipRenderer.FitFont(e.Graphics, j.cols, width))
                {
                    float usable = e.PageSettings.PrintableArea.Height;
                    int fit = Math.Max(1, (int)(usable / SlipRenderer.LineHeight(font)));
                    int count = Math.Min(fit, lines.Length - next);
                    SlipRenderer.Draw(e.Graphics, font, lines, next, count);
                    next += count;
                    e.HasMorePages = next < lines.Length;
                }
            };
            doc.Print();
        }
    }
}

/// <summary>Windows print spooler: printer state, waiting jobs and raw bytes.</summary>
public static class WinSpool
{
    public const uint JOB_CONTROL_RESTART = 4;
    public const uint JOB_CONTROL_DELETE = 5;
    public const uint JOB_STATUS_ERROR = 0x2;
    public const uint JOB_STATUS_BLOCKED = 0x200;
    const uint PRINTER_ATTRIBUTE_WORK_OFFLINE = 0x400;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct PRINTER_INFO_2
    {
        public string pServerName, pPrinterName, pShareName, pPortName, pDriverName, pComment, pLocation;
        public IntPtr pDevMode;
        public string pSepFile, pPrintProcessor, pDatatype, pParameters;
        public IntPtr pSecurityDescriptor;
        public uint Attributes, Priority, DefaultPriority, StartTime, UntilTime, Status, cJobs, AveragePPM;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct JOB_INFO_1
    {
        public uint JobId;
        public string pPrinterName, pMachineName, pUserName, pDocument, pDatatype, pStatus;
        public uint Status, Priority, Position, TotalPages, PagesPrinted;
        public long SubmittedLow, SubmittedHigh;
    }

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    class DOC_INFO_1
    {
        public string pDocName, pOutputFile, pDatatype;
    }

    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool OpenPrinter(string name, out IntPtr handle, IntPtr defaults);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool ClosePrinter(IntPtr handle);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool GetPrinter(IntPtr handle, uint level, IntPtr buffer, uint size, out uint needed);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumPrinters(uint flags, string name, uint level, IntPtr buffer, uint size, out uint needed, out uint count);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool EnumJobs(IntPtr handle, uint first, uint max, uint level, IntPtr buffer, uint size, out uint needed, out uint count);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool SetJob(IntPtr handle, uint jobId, uint level, IntPtr info, uint command);
    [DllImport("winspool.drv", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern uint StartDocPrinter(IntPtr handle, uint level, [In] DOC_INFO_1 info);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool EndDocPrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool StartPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool EndPagePrinter(IntPtr handle);
    [DllImport("winspool.drv", SetLastError = true)]
    static extern bool WritePrinter(IntPtr handle, byte[] data, int length, out int written);

    static T WithPrinter<T>(string name, Func<IntPtr, T> use)
    {
        IntPtr h;
        if (!OpenPrinter(name, out h, IntPtr.Zero)) throw new Exception("Printer \"" + name + "\" is not installed on this PC");
        try { return use(h); }
        finally { ClosePrinter(h); }
    }

    /// <summary>Why the printer cannot print right now, or null when it is ready.</summary>
    public static string Problem(string name)
    {
        return WithPrinter(name, delegate(IntPtr h)
        {
            uint needed;
            GetPrinter(h, 2, IntPtr.Zero, 0, out needed);
            if (needed == 0) return null;
            IntPtr buf = Marshal.AllocHGlobal((int)needed);
            try
            {
                if (!GetPrinter(h, 2, buf, needed, out needed)) return null;
                PRINTER_INFO_2 p = (PRINTER_INFO_2)Marshal.PtrToStructure(buf, typeof(PRINTER_INFO_2));
                return Describe(p.Status, p.Attributes);
            }
            finally { Marshal.FreeHGlobal(buf); }
        });
    }

    static string Describe(uint status, uint attributes)
    {
        if ((status & 0x18) != 0 || (status & 0x40) != 0) return (status & 0x8) != 0 ? "Paper jam" : "Out of paper";
        if ((status & 0x400000) != 0) return "Printer cover is open";
        if ((status & 0x1) != 0) return "Printing is paused in Windows";
        if ((attributes & PRINTER_ATTRIBUTE_WORK_OFFLINE) != 0 || (status & 0x1080) != 0) return "Printer is off or disconnected";
        if ((status & 0x100002) != 0) return "Printer reports an error";
        return null;
    }

    public static List<object> List()
    {
        List<object> result = new List<object>();
        uint needed, count;
        EnumPrinters(6, null, 2, IntPtr.Zero, 0, out needed, out count); // local + connected
        if (needed == 0) return result;
        IntPtr buf = Marshal.AllocHGlobal((int)needed);
        try
        {
            if (!EnumPrinters(6, null, 2, buf, needed, out needed, out count)) return result;
            int size = Marshal.SizeOf(typeof(PRINTER_INFO_2));
            for (int i = 0; i < count; i++)
            {
                PRINTER_INFO_2 p = (PRINTER_INFO_2)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + (long)i * size), typeof(PRINTER_INFO_2));
                string port = p.pPortName ?? "";
                bool isVirtual = port.StartsWith("PORTPROMPT", StringComparison.OrdinalIgnoreCase) || port.StartsWith("nul", StringComparison.OrdinalIgnoreCase)
                    || port.StartsWith("SHRFAX", StringComparison.OrdinalIgnoreCase) || port.IndexOf("OneNote", StringComparison.OrdinalIgnoreCase) >= 0;
                result.Add(new { name = p.pPrinterName, port = port, isVirtual = isVirtual, problem = Describe(p.Status, p.Attributes) });
            }
        }
        finally { Marshal.FreeHGlobal(buf); }
        return result;
    }

    static List<JOB_INFO_1> Jobs(IntPtr h)
    {
        List<JOB_INFO_1> list = new List<JOB_INFO_1>();
        uint needed, count;
        EnumJobs(h, 0, 999, 1, IntPtr.Zero, 0, out needed, out count);
        if (needed == 0) return list;
        IntPtr buf = Marshal.AllocHGlobal((int)needed);
        try
        {
            if (!EnumJobs(h, 0, 999, 1, buf, needed, out needed, out count)) throw new Exception("Could not read the Windows print queue");
            int size = Marshal.SizeOf(typeof(JOB_INFO_1));
            for (int i = 0; i < count; i++)
                list.Add((JOB_INFO_1)Marshal.PtrToStructure(new IntPtr(buf.ToInt64() + (long)i * size), typeof(JOB_INFO_1)));
        }
        finally { Marshal.FreeHGlobal(buf); }
        return list;
    }

    /// <summary>Spooler status of our document, or null once it has been printed.</summary>
    public static uint? JobStatus(string printer, string doc)
    {
        return WithPrinter<uint?>(printer, delegate(IntPtr h)
        {
            foreach (JOB_INFO_1 j in Jobs(h))
            {
                // Printed (0x80) or complete (0x1000) jobs can stay listed when "keep printed documents" is on
                if (j.pDocument == doc && (j.Status & 0x1080) == 0) return j.Status;
            }
            return null;
        });
    }

    public static void ControlJob(string printer, string doc, uint command)
    {
        try
        {
            WithPrinter(printer, delegate(IntPtr h)
            {
                foreach (JOB_INFO_1 j in Jobs(h).Where(x => x.pDocument == doc)) SetJob(h, j.JobId, 0, IntPtr.Zero, command);
                return true;
            });
        }
        catch { }
    }

    public static void SendRaw(string printer, string doc, byte[] data)
    {
        WithPrinter(printer, delegate(IntPtr h)
        {
            if (StartDocPrinter(h, 1, new DOC_INFO_1 { pDocName = doc, pDatatype = "RAW" }) == 0) return false;
            int written;
            StartPagePrinter(h);
            WritePrinter(h, data, data.Length, out written);
            EndPagePrinter(h);
            EndDocPrinter(h);
            return true;
        });
    }
}

public class HttpApi
{
    readonly HttpListener listener = new HttpListener();
    readonly PrintQueue queue;
    readonly string originsFile;
    readonly JavaScriptSerializer json = new JavaScriptSerializer { MaxJsonLength = 20000000 };

    public HttpApi(int port, PrintQueue queue, string dataDir)
    {
        this.queue = queue;
        originsFile = Path.Combine(dataDir, "allowed-sites.txt");
        listener.Prefixes.Add("http://127.0.0.1:" + port + "/");
    }

    public void Start()
    {
        listener.Start();
        Thread t = new Thread(delegate()
        {
            while (true)
            {
                HttpListenerContext ctx = listener.GetContext();
                ThreadPool.QueueUserWorkItem(delegate { Handle(ctx); });
            }
        }) { IsBackground = true };
        t.Start();
    }

    /// <summary>Only the POS may print: any other website open on this PC is refused.</summary>
    bool Allowed(string origin)
    {
        Uri u;
        if (string.IsNullOrEmpty(origin) || !Uri.TryCreate(origin, UriKind.Absolute, out u)) return false;
        if (u.Host == "localhost" || u.Host == "127.0.0.1" || u.Host == "tauri.localhost") return true;
        if (u.Scheme == "https" && (u.Host == "aliyamtechnologies.in" || u.Host == "www.aliyamtechnologies.in")) return true;
        return File.Exists(originsFile) && File.ReadAllLines(originsFile).Any(x => x.Trim().TrimEnd('/') == origin);
    }

    void Handle(HttpListenerContext ctx)
    {
        try
        {
            string origin = ctx.Request.Headers["Origin"];
            HttpListenerResponse res = ctx.Response;
            if (!Allowed(origin)) { Reply(ctx, 403, new { ok = false, error = "This site may not use the print helper" }); return; }
            res.AddHeader("Access-Control-Allow-Origin", origin);
            res.AddHeader("Vary", "Origin");
            res.AddHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
            res.AddHeader("Access-Control-Allow-Headers", "Content-Type");
            res.AddHeader("Access-Control-Allow-Private-Network", "true");
            res.AddHeader("Access-Control-Max-Age", "600");
            if (ctx.Request.HttpMethod == "OPTIONS") { res.StatusCode = 204; res.Close(); return; }

            string path = ctx.Request.Url.AbsolutePath;
            if (ctx.Request.HttpMethod == "GET" && path == "/status")
            {
                Reply(ctx, 200, Status());
                return;
            }
            if (ctx.Request.HttpMethod == "GET" && path == "/printers")
            {
                Reply(ctx, 200, new { ok = true, printers = WinSpool.List() });
                return;
            }
            if (ctx.Request.HttpMethod == "POST" && (path == "/print" || path == "/cancel"))
            {
                string body;
                using (StreamReader r = new StreamReader(ctx.Request.InputStream, Encoding.UTF8)) body = r.ReadToEnd();
                PrintJob j = json.Deserialize<PrintJob>(body);
                if (j == null || string.IsNullOrEmpty(j.id)) { Reply(ctx, 400, new { ok = false, error = "Missing id" }); return; }
                if (path == "/cancel") queue.Cancel(j.id);
                else
                {
                    bool lan = j.type == "LAN" && !string.IsNullOrEmpty(j.host);
                    bool win = j.type == "WINDOWS" && !string.IsNullOrEmpty(j.printerName);
                    if ((!lan && !win) || string.IsNullOrEmpty(j.text) || j.cols < 10 || j.cols > 100)
                    {
                        Reply(ctx, 400, new { ok = false, error = "Incomplete print job" });
                        return;
                    }
                    if (j.port <= 0) j.port = 9100;
                    queue.Add(j);
                }
                Reply(ctx, 200, Status());
                return;
            }
            Reply(ctx, 404, new { ok = false });
        }
        catch (Exception ex)
        {
            try { Reply(ctx, 500, new { ok = false, error = ex.Message }); } catch { }
        }
    }

    object Status()
    {
        return new
        {
            ok = true,
            version = Program.Version,
            jobs = queue.Snapshot().Select(j => new { j.id, j.title, printer = j.type == "LAN" ? j.host : j.printerName, j.problem }).ToList()
        };
    }

    void Reply(HttpListenerContext ctx, int status, object body)
    {
        byte[] data = Encoding.UTF8.GetBytes(json.Serialize(body));
        ctx.Response.StatusCode = status;
        ctx.Response.ContentType = "application/json; charset=utf-8";
        ctx.Response.AddHeader("Cache-Control", "no-store");
        ctx.Response.OutputStream.Write(data, 0, data.Length);
        ctx.Response.Close();
    }
}
