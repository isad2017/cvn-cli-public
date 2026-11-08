using System;
using System.Diagnostics;
using System.IO;
using System.Linq;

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
            CreateNoWindow = true
        };
        using (Process child = Process.Start(start)) {
            child.WaitForExit();
            return child.ExitCode;
        }
    }
}
