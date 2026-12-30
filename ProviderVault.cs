using System;
using System.IO;
using System.Security.Cryptography;
using System.Text;

// A small pipe-only bridge to Windows DPAPI. No user value is a command-line
// argument. The desktop never asks a client CLI to handle a provider key.
internal static class ProviderVault
{
    private static readonly Encoding Utf8 = new UTF8Encoding(false,true);
    public static int Main()
    {
        if(!Console.IsInputRedirected || !Console.IsOutputRedirected)return 2;
        byte[] clear=null;
        try {
            var input = Console.In.ReadToEnd();
            if(input.Length > 32768)return 2;
            var parts = input.Split('\n');
            if(parts.Length!=3 || parts[1].Length!=64)return 2;
            foreach(var c in parts[1]) if("0123456789abcdef".IndexOf(c)<0)return 2;
            var entropy = Utf8.GetBytes("Resonance.provider.v1/" + parts[1]);
            var bytes = Convert.FromBase64String(parts[2]);
            if(parts[0]=="seal") {
                clear=bytes;
                if(clear.Length==0 || clear.Length>8192)return 2;
                Console.Out.Write(Convert.ToBase64String(ProtectedData.Protect(clear,entropy,DataProtectionScope.CurrentUser)));
            }else if(parts[0]=="open") {
                clear=ProtectedData.Unprotect(bytes,entropy,DataProtectionScope.CurrentUser);
                if(clear.Length==0 || clear.Length>8192)return 2;
                Console.Out.Write(Convert.ToBase64String(clear));
            }else return 2;
            return 0;
        }catch(Exception){return 3;}
        finally{if(clear!=null)Array.Clear(clear,0,clear.Length);}
    }
}
