using System;
using System.Diagnostics;
using System.IO;
using System.Linq;
using System.Threading;

/// <summary>
/// Chrome starts this executable as a native messaging host, connecting its
/// stdin/stdout to pipes. The Node child therefore needs its own redirected
/// handles with the bytes pumped through: a child started without redirection
/// inherits no usable std handles and hangs waiting for a message that never
/// arrives (which leaves the extension badge stuck on "Refreshing…").
/// </summary>
public static class CvnCliNativeHostLauncher
{
    private static string Quote(string value)
    {
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }

    public static int Main(string[] args)
    {
        string directory = AppDomain.CurrentDomain.BaseDirectory;
        string[] config = File.ReadAllLines(Path.Combine(directory, "host-config.txt"));
        if (config.Length < 2) return 2;

        var start = new ProcessStartInfo {
            FileName = config[0],
            Arguments = Quote(config[1]) + " " + String.Join(" ", args.Select(Quote)),
            UseShellExecute = false,
            CreateNoWindow = true,
            RedirectStandardInput = true,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };

        using (Process child = Process.Start(start)) {
            Thread uplink = new Thread(delegate() { PumpInput(child); });
            uplink.IsBackground = true;
            uplink.Start();

            Thread errLink = new Thread(delegate() { PumpErrors(child); });
            errLink.IsBackground = true;
            errLink.Start();

            try {
                Stream stdout = Console.OpenStandardOutput();
                child.StandardOutput.BaseStream.CopyTo(stdout);
                stdout.Flush();
            } catch (Exception) { }

            try {
                child.WaitForExit();
                return child.ExitCode;
            } catch (Exception) {
                return 0;
            }
        }
    }

    private static void PumpInput(Process child)
    {
        try {
            Stream stdin = Console.OpenStandardInput();
            Stream toChild = child.StandardInput.BaseStream;
            byte[] buffer = new byte[8192];
            int read;
            while ((read = stdin.Read(buffer, 0, buffer.Length)) > 0) {
                toChild.Write(buffer, 0, read);
                toChild.Flush();
            }
        } catch (Exception) {
        } finally {
            try { child.StandardInput.Close(); } catch (Exception) { }
        }
    }

    private static void PumpErrors(Process child)
    {
        try {
            child.StandardError.BaseStream.CopyTo(Console.OpenStandardError());
        } catch (Exception) { }
    }
}
