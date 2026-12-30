// Compiled on windows-2022 with the Windows .NET Framework compiler.
// One immutable model per binary. No external process, elevation or telemetry.
using System;
using System.IO;
using System.Net;
using System.Net.Http;
using System.Drawing;
using System.Threading;
using System.Threading.Tasks;
using System.Security.Cryptography;
using System.Windows.Forms;

internal sealed class WeightInstaller : Form
{
#if PIANO
    const string Model = "Piano CRNN";
    const string Hash = "0e451a3dc04c4eba1b7ba980264ccaeafe45b115252d3d5892bbc5764c45356e";
    const long ExpectedSize = 154214202;
    const string Url = "https://huggingface.co/ossia-music/piano-transcription-onnx/resolve/909c172ce0fc045c2953644aa7b9c85a7d428447/piano_transcription.onnx";
    const string FileName = "piano_transcription.onnx";
    const string Terms = "Q. Kong · CC BY 4.0 · ONNX от Ossia · huggingface.co\nФортепиано, 88 клавиш. Нужна Nota с поддержкой Piano CRNN.";
    const string License = "https://huggingface.co/ossia-music/piano-transcription-onnx";
#else
#if FOUR
    const string Model = "HT Demucs 4";
    const string Hash = "8726e21a993978c7ba086d3872e7608d7d5bfca646ca4aca459ffda844faa8b4";
    const long ExpectedSize = 84141911;
    const string Remote = "955717e8-8726e21a.th";
#elif SIX
    const string Model = "HT Demucs 6";
    const string Hash = "34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd";
    const long ExpectedSize = 54996327;
    const string Remote = "5c90dfd2-34c22ccb.th";
#else
#error Select a known model
#endif
    const string Url = "https://dl.fbaipublicfiles.com/demucs/hybrid_transformer/" + Remote;
    const string FileName = "nota-model-" + Hash + ".th";
    const string Terms = "Meta · dl.fbaipublicfiles.com · только для научных целей.\nРазделение инструментов. Нужен отдельный модуль Demucs.";
    const string License = "https://github.com/facebookresearch/demucs/issues/327#issuecomment-1134828611";
#endif
    readonly Button choose = new Button { Text = "Выбрать папку" };
    readonly Button start = new Button { Text = "Установить", Enabled = false };
    readonly Label folder = new Label { Text = "Папка не выбрана", AutoEllipsis = true };
    readonly Label status = new Label();
    readonly CheckBox accept = new CheckBox { Text = "Принимаю условия использования весов" };
    readonly ProgressBar bar = new ProgressBar();
    CancellationTokenSource running;
    string directory;

    WeightInstaller()
    {
        Text = "Nota  ·  " + Model;
        Icon = Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        Font = new Font("Segoe UI", 10);
        BackColor = Color.FromArgb(22,22,22);
        ForeColor = Color.WhiteSmoke;
        ClientSize = new Size(576, 402);
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        Add(new Label { Text = "NOTA    /    " + Model + "    ·    " + (ExpectedSize/1048576.0).ToString("F1") + " МиБ",
            Font = new Font("Consolas", 17, FontStyle.Bold) }, 24, 21, 528, 36);
        Add(new Label { Text = Terms }, 24, 64, 528, 48);
        LinkLabel link = new LinkLabel { Text = "Условия и источник ↗", LinkColor = Color.WhiteSmoke, VisitedLinkColor = Color.Silver };
        link.LinkClicked += (s,e) => {
            try { System.Diagnostics.Process.Start(License); }
            catch { MessageBox.Show(License); }
        };
        Add(link, 24, 114, 220, 26);
        Add(new Label { Text = "Укажите ту же папку, что в Nota → Настройки → Диски." }, 24, 153, 525, 27);
        Add(choose, 24, 186, 152, 36);
        Add(folder, 190, 191, 362, 42);
        Add(accept, 24, 235, 520, 28);
        Add(bar, 24, 276, 528, 9);
        Add(status, 24, 298, 528, 50);
        Add(start, 399, 346, 153, 38);
        start.BackColor = Color.FromArgb(198, 24, 35);
        choose.Click += (s,e) => {
            using (var dialog = new FolderBrowserDialog()) {
                dialog.Description = "Папка для моделей Nota";
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                directory = Destination(dialog.SelectedPath);
                folder.Text = directory;
                status.Text = "";
                start.Enabled = accept.Checked;
            }
        };
        accept.CheckedChanged += (s,e) => start.Enabled = directory != null && accept.Checked;
        start.Click += Install;
        FormClosing += (s,e) => { if (running != null) { running.Cancel(); e.Cancel = true; } };
    }

    void Add(Control control, int x, int y, int width, int height)
    {
        control.SetBounds(x,y,width,height);
        var button = control as Button;
        if (button != null) {
            button.FlatStyle = FlatStyle.Flat;
            button.FlatAppearance.BorderSize = 0;
            button.BackColor = Color.FromArgb(50,50,50);
        }
        Controls.Add(control);
    }

    static string Destination(string root)
    {
        var path = Path.GetFullPath(root).TrimEnd(Path.DirectorySeparatorChar);
        if (path.EndsWith(@"\Nota\Models", StringComparison.OrdinalIgnoreCase)) return path;
        return Path.Combine(Path.GetFullPath(root), "Nota", "Models");
    }

    static bool Valid(string path, long length, string digest)
    {
        using (var file = File.OpenRead(path))
        using (var sha = SHA256.Create()) {
            return file.Length == length && BitConverter.ToString(sha.ComputeHash(file))
                .Replace("-", "").Equals(digest, StringComparison.OrdinalIgnoreCase);
        }
    }

    static async Task Save(Stream source, string target, long size, string digest,
                           IProgress<int> progress, CancellationToken token)
    {
        string temp = target + "." + Guid.NewGuid().ToString("N") + ".part";
        try {
            using (var file = new FileStream(temp, FileMode.CreateNew, FileAccess.Write, FileShare.None)) {
                byte[] buffer = new byte[131072];
                long total = 0;
                int last = -1;
                while (true) {
                    int count = await source.ReadAsync(buffer,0,buffer.Length,token).ConfigureAwait(false);
                    if (count == 0) break;
                    total += count;
                    if (total > size) throw new InvalidDataException("Слишком большой файл");
                    file.Write(buffer,0,count);
                    int percent = (int)(100*total/size);
                    if (last != percent) progress.Report(last = percent);
                }
            }
            token.ThrowIfCancellationRequested();
            if (!Valid(temp,size,digest)) throw new InvalidDataException("Не совпадает размер или SHA-256. Повторите загрузку.");
            token.ThrowIfCancellationRequested();
            File.Move(temp,target);
        } finally {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }

    async void Install(object sender, EventArgs e)
    {
        if (running != null) { running.Cancel(); return; }
        running = new CancellationTokenSource(TimeSpan.FromMinutes(30));
        var token = running.Token;
        choose.Enabled = accept.Enabled = false;
        start.Text = "Отменить";
        status.Text = "Проверка папки…";
        bar.Value = 0;
        var progress = new Progress<int>(p => { bar.Value = p; status.Text = p == 100 ? "Проверка SHA-256…" : "Загрузка · " + p + " %"; });
        try {
            Directory.CreateDirectory(directory);
            string target = Path.Combine(directory, FileName);
            if (File.Exists(target)) {
                if (!await Task.Run(() => Valid(target,ExpectedSize,Hash))) throw new IOException("Файл уже существует и не прошёл проверку. Переместите его вручную.");
                status.Text = "Модель уже установлена. SHA-256 совпадает.";
                bar.Value = 100;
                return;
            }
            status.Text = "Соединение с источником…";
            using (var client = new HttpClient())
            using (var response = await client.GetAsync(Url, HttpCompletionOption.ResponseHeadersRead, token)) {
                response.EnsureSuccessStatusCode();
                if (response.RequestMessage.RequestUri.Scheme != "https") throw new IOException("Требуется HTTPS.");
                using (var input = await response.Content.ReadAsStreamAsync())
                using (token.Register(() => input.Dispose())) {
                    await Task.Run(() => Save(input,target,ExpectedSize,Hash,progress,token));
                }
            }
            status.Text = "Установлено. SHA-256 совпадает. Откройте «Модели» в Nota.";
        } catch (Exception ex) {
            status.Text = token.IsCancellationRequested ? "Установка отменена." : "Ошибка · " + ex.Message;
        } finally {
            running.Dispose();
            running = null;
            start.Text = "Установить";
            choose.Enabled = accept.Enabled = true;
        }
    }

    // Exercise the same atomic write and verification path on Windows without network access.
    static int Check()
    {
        string path = Destination(Path.Combine(Path.GetTempPath(),Guid.NewGuid().ToString()));
        Directory.CreateDirectory(path);
        string file = Path.Combine(path,FileName);
        try {
            if (Destination(path) != path || Hash.Length != 64 || ExpectedSize < 1 || !Url.StartsWith("https://")) return 1;
            var progress = new Progress<int>();
            try {
                Save(new MemoryStream(new byte[1]),file,1,Hash,progress,CancellationToken.None).GetAwaiter().GetResult();
                return 2;
            } catch (InvalidDataException) {}
            if (Directory.GetFiles(path).Length != 0) return 3;
            Save(new MemoryStream(new byte[0]),file,0,"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",progress,CancellationToken.None).GetAwaiter().GetResult();
            if (!File.Exists(file)) return 4;
            return 0;
        } finally { File.Delete(file); Directory.Delete(path); }
    }

    [STAThread]
    static int Main(string[] args)
    {
        // Use the OS protocol policy on Windows 11 even for the inbox compiler.
        ServicePointManager.SecurityProtocol = SecurityProtocolType.SystemDefault;
        if (args.Length == 1 && args[0] == "--self-test") {
            int result = Check();
            using (var window = new WeightInstaller()) {
                if (window.start.Enabled || window.accept.Checked) return 5;
            }
            return result;
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        Application.Run(new WeightInstaller());
        return 0;
    }
}
