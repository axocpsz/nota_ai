// Compiled on windows-2022 with the Windows .NET Framework compiler.
// One immutable model per binary. No elevation or telemetry.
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
#if PIANO
    readonly Button browse = new Button { Text = "Из файла…", Enabled = false };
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
#if PIANO
        ClientSize = new Size(576, 478);
#else
        ClientSize = new Size(576, 402);
#endif
        FormBorderStyle = FormBorderStyle.FixedDialog;
        MaximizeBox = false;
        StartPosition = FormStartPosition.CenterScreen;
        AutoScaleMode = AutoScaleMode.Dpi;
        Add(new Label { Text = "NOTA    /    " + Model + "  ·  " + (ExpectedSize/1048576.0).ToString("F1") + " МиБ",
            Font = new Font("Consolas", 14, FontStyle.Bold) }, 24, 21, 528, 36);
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
#if PIANO
        var direct = new LinkLabel { Text = "Скачать ONNX в браузере ↗", LinkColor = Color.WhiteSmoke };
        direct.LinkClicked += (s,e) => {
            try { System.Diagnostics.Process.Start(Url + "?download=true"); }
            catch { MessageBox.Show(Url); }
        };
        Add(direct, 24, 303, 350, 28);
        Add(status, 24, 340, 528, 69);
        Add(browse, 24, 418, 153, 38);
        Add(start, 399, 418, 153, 38);
        browse.Click += Install;
#else
        Add(status, 24, 298, 528, 50);
        Add(start, 399, 346, 153, 38);
#endif
        start.BackColor = Color.FromArgb(198, 24, 35);
        choose.Click += (s,e) => {
            using (var dialog = new FolderBrowserDialog()) {
                dialog.Description = "Папка для моделей Nota";
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                directory = Destination(dialog.SelectedPath);
                folder.Text = directory;
                status.Text = "";
                UpdateButtons();
            }
        };
        accept.CheckedChanged += (s,e) => UpdateButtons();
        start.Click += Install;
        FormClosing += (s,e) => { if (running != null) { running.Cancel(); e.Cancel = true; } };
    }

    void UpdateButtons()
    {
        start.Enabled = directory != null && accept.Checked;
#if PIANO
        browse.Enabled = running == null && start.Enabled;
#endif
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
                           IProgress<int> progress, CancellationToken token, Action finish = null)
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
            if (finish != null) finish();
            if (!Valid(temp,size,digest)) throw new InvalidDataException("Не совпадает размер или SHA-256. Повторите загрузку.");
            token.ThrowIfCancellationRequested();
            File.Move(temp,target);
        } finally {
            if (File.Exists(temp)) File.Delete(temp);
        }
    }

    static async Task ManagedDownload(string target, IProgress<int> progress, CancellationToken token)
    {
        using (var client = new HttpClient()) {
            client.DefaultRequestHeaders.UserAgent.ParseAdd("Nota-Installer/0.1.5");
            using (var response = await client.GetAsync(Url, HttpCompletionOption.ResponseHeadersRead, token).ConfigureAwait(false)) {
                if (!response.IsSuccessStatusCode) throw new HttpRequestException("HTTP " + (int)response.StatusCode);
                if (response.RequestMessage.RequestUri.Scheme != "https") throw new IOException("Требуется HTTPS.");
                using (var input = await response.Content.ReadAsStreamAsync().ConfigureAwait(false))
                using (token.Register(() => input.Dispose())) {
                    await Save(input,target,ExpectedSize,Hash,progress,token).ConfigureAwait(false);
                }
            }
        }
    }

#if PIANO
    // Use the system binary only. No shell, user arguments, curlrc or insecure redirects.
    static async Task WindowsDownload(string target, IProgress<int> progress, CancellationToken token)
    {
        var info = new System.Diagnostics.ProcessStartInfo {
            FileName = Path.Combine(Environment.SystemDirectory, "curl.exe"),
            Arguments = "-q --fail --silent --location --proto =https --proto-redir =https " +
                        "--max-redirs 8 --connect-timeout 15 --speed-limit 1 --speed-time 45 " +
                        "--user-agent Nota-Installer/0.1.5 " + Url + "?download=true",
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true
        };
        using (var process = System.Diagnostics.Process.Start(info)) {
            Action stop = () => {
                try { if (!process.HasExited) process.Kill(); }
                catch (InvalidOperationException) {}
                catch (System.ComponentModel.Win32Exception) {}
            };
            using (token.Register(stop)) {
                try {
                    using (var input = process.StandardOutput.BaseStream) {
                        await Save(input,target,ExpectedSize,Hash,progress,token, () => {
                            process.WaitForExit();
                            if (process.ExitCode != 0) throw new HttpRequestException("curl " + process.ExitCode);
                        }).ConfigureAwait(false);
                    }
                } finally { stop(); }
            }
        }
    }
#endif

    static async Task Transfer(string local, string target, IProgress<int> progress, CancellationToken token)
    {
        token.ThrowIfCancellationRequested();
#if PIANO
        if (local != null) {
            using (var input = File.OpenRead(local))
                await Save(input,target,ExpectedSize,Hash,progress,token).ConfigureAwait(false);
            return;
        }
        try {
            await WindowsDownload(target,progress,token).ConfigureAwait(false);
            return;
        } catch (Exception ex) {
            if (!(ex is InvalidDataException || ex is HttpRequestException ||
                  ex is System.ComponentModel.Win32Exception)) throw;
            token.ThrowIfCancellationRequested();
            progress.Report(-1);
        }
#endif
        await ManagedDownload(target,progress,token).ConfigureAwait(false);
    }

    static string Explain(Exception ex)
    {
        WebException network = null;
        for (var cause = ex; cause != null; cause = cause.InnerException) {
            if (cause is WebException) { network = (WebException)cause; break; }
        }
        string reason = network == null ? ex.GetBaseException().Message : network.Status.ToString();
#if PIANO
        if (ex is HttpRequestException || network != null || ex is TaskCanceledException ||
            ex is InvalidDataException)
            return "Сбой · " + reason + ". Скачайте ONNX в браузере и нажмите «Из файла…».";
#endif
        return "Ошибка · " + reason;
    }

    async void Install(object sender, EventArgs e)
    {
        if (running != null) { running.Cancel(); return; }
        string local = null;
#if PIANO
        if (sender == browse) {
            using (var dialog = new OpenFileDialog { Filter = "Piano CRNN (*.onnx)|*.onnx" }) {
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                local = dialog.FileName;
            }
        }
#endif
        running = new CancellationTokenSource(TimeSpan.FromMinutes(30));
        var token = running.Token;
        UpdateButtons();
        choose.Enabled = accept.Enabled = false;
        start.Text = "Отменить";
        status.Text = "Проверка папки…";
        bar.Value = 0;
        var progress = new Progress<int>(p => {
            bar.Value = Math.Max(0,p);
            if (p < 0) status.Text = "Повторная попытка через .NET…";
            else if (p == 100) status.Text = "Проверка SHA-256…";
            else status.Text = (local == null ? "Загрузка · " : "Копирование · ") + p + " %";
        });
        try {
            Directory.CreateDirectory(directory);
            string target = Path.Combine(directory, FileName);
            if (File.Exists(target)) {
                if (!await Task.Run(() => Valid(target,ExpectedSize,Hash))) throw new IOException("Файл уже существует и не прошёл проверку. Переместите его вручную.");
                status.Text = "Модель уже установлена. SHA-256 совпадает.";
                bar.Value = 100;
                return;
            }
            status.Text = local == null ? "Соединение с источником…" : "Импорт файла…";
            await Task.Run(() => Transfer(local,target,progress,token));
            status.Text = "Установлено. SHA-256 совпадает. Откройте «Модели» в Nota.";
        } catch (Exception ex) {
            status.Text = token.IsCancellationRequested ? "Установка отменена." : Explain(ex);
        } finally {
            running.Dispose();
            running = null;
            start.Text = "Установить";
            choose.Enabled = accept.Enabled = true;
            UpdateButtons();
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
#if PIANO
            File.WriteAllBytes(file, new byte[] { 1, 2, 3 });
            try {
                Transfer(file,file + ".import",progress,CancellationToken.None).GetAwaiter().GetResult();
                return 6;
            } catch (InvalidDataException) {}
            try {
                Transfer(file,file + ".import",progress,new CancellationToken(true)).GetAwaiter().GetResult();
                return 7;
            } catch (OperationCanceledException) {}
            File.Delete(file);
#endif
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
