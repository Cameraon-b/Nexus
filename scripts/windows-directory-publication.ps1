# Fixed native transaction; no command-line/environment helper selection.
$ErrorActionPreference='Stop'
$ProgressPreference='SilentlyContinue'
Add-Type @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;
public static class PublicationNative {
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern SafeFileHandle CreateFile(string p,uint a,uint s,IntPtr sa,uint d,uint f,IntPtr t);
 [DllImport("kernel32.dll",SetLastError=true)] public static extern bool GetFileInformationByHandle(SafeFileHandle h,out Info i);
 [StructLayout(LayoutKind.Sequential)] public struct Info { public uint attr,cl,ch,al,ah,wl,wh,vol,hi,lo,links,indexHi,indexLo; }
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode,SetLastError=true)] public static extern uint GetFinalPathNameByHandle(SafeFileHandle h,StringBuilder b,uint n,uint f);
 [DllImport("ntdll.dll")] public static extern int NtSetInformationFile(SafeFileHandle h,IntPtr status,IntPtr b,uint n,int c);
 public static string Id(SafeFileHandle h) { Info i; if(!GetFileInformationByHandle(h,out i) || (i.attr & 0x410)!=0x10) throw new Exception(); return i.vol+":"+i.indexHi+":"+i.indexLo; }
 public static string Path(SafeFileHandle h) { var b=new StringBuilder(32768); uint n=GetFinalPathNameByHandle(h,b,32768,0); if(n==0||n>=32768)throw new Exception();return b.ToString().Substring(4).TrimEnd('\\'); }
 public static void Move(SafeFileHandle h,SafeFileHandle target,string dest) {
  byte[] name=Encoding.Unicode.GetBytes(dest); int off=IntPtr.Size==8?20:12; IntPtr b=Marshal.AllocHGlobal(off+name.Length);
  IntPtr status=Marshal.AllocHGlobal(IntPtr.Size*2);
  try { for(int i=0;i<off;i++)Marshal.WriteByte(b,i,0); Marshal.WriteIntPtr(b,IntPtr.Size==8?8:4,target.DangerousGetHandle()); Marshal.WriteInt32(b,off-4,name.Length); Marshal.Copy(name,0,IntPtr.Add(b,off),name.Length);
   if(NtSetInformationFile(h,status,b,(uint)(off+name.Length),10)!=0)throw new Exception();
  } finally {Marshal.FreeHGlobal(status);Marshal.FreeHGlobal(b);}
 }
}
'@
$x=[Console]::In.ReadToEnd()|ConvertFrom-Json
$held=[Collections.Generic.List[Microsoft.Win32.SafeHandles.SafeFileHandle]]::new()
function Open-Bound($p,$delete=$false,$target=$false) {
 $access=0x20080; $share=3
 if($target){$access=$access -bor 4}
 if($delete){$access=$access -bor 0x10000;$share=7}
 $h=[PublicationNative]::CreateFile($p,$access,$share,[IntPtr]::Zero,3,0x02200000,[IntPtr]::Zero)
 if($h.IsInvalid){throw 'refused'}
 $held.Add($h)
 if([PublicationNative]::Path($h) -ine $p.TrimEnd('\')){throw 'refused'}
 $id=[PublicationNative]::Id($h)
 $a=Get-Acl -LiteralPath $p
 $u=[Security.Principal.WindowsIdentity]::GetCurrent().User.Value
 $trusted=@($u,'S-1-5-18','S-1-5-32-544','S-1-5-80-956008885-3418522649-1831038044-1853292631-2271478464')
 if($a.GetOwner([Security.Principal.SecurityIdentifier]).Value -notin $trusted){throw 'refused'}
 $raw=[Security.AccessControl.RawSecurityDescriptor]::new($a.GetSecurityDescriptorBinaryForm(),0)
 if($null -eq $raw.DiscretionaryAcl){throw 'refused'}
 $mask=0xD0156
 # A volume root cannot itself be replaced; creating unrelated siblings is not
 # authority over a held, protected child. Inherit-only rules do not apply here.
 if([IO.Path]::GetPathRoot($p) -eq $p){$mask=0xD0150}
 foreach($r in $a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier])) {
  if(($r.PropagationFlags -band [Security.AccessControl.PropagationFlags]::InheritOnly) -ne 0){continue}
  if($r.AccessControlType -eq 'Allow' -and $r.IdentityReference.Value -notin $trusted -and ($r.FileSystemRights -band $mask) -ne 0){throw 'refused'}
 }
 return @{path=$p;id=$id;acl=$a.Sddl;handle=$h}
}
function Public($b){return @{path=$b.path;id=$b.id;acl=$b.acl}}
try {
 if($x.action -eq 'bind') {
  $out=@(foreach($p in $x.paths){Public (Open-Bound $p)})
  ConvertTo-Json -InputObject $out -Compress
 } else {
  foreach($b in $x.binding){$v=Open-Bound $b.path;if($v.id -ne $b.id -or $v.acl -ne $b.acl){throw 'refused'}}
  if($x.action -eq 'publish') {
   $target=Open-Bound $x.custody $false $true
   $expected=@($x.binding)[-1]
   if($target.id -ne $expected.id -or $target.acl -ne $expected.acl){throw 'refused'}
   $source=Open-Bound $x.source.path
   if($source.id -ne $x.source.id -or $source.acl -ne $x.source.acl){throw 'refused'}
   $object=Open-Bound $x.stage $true
   if($object.id -ne $x.object.id -or $object.acl -ne $x.object.acl){throw 'refused'}
   $id=$object.id
   [PublicationNative]::Move($object.handle,$target.handle,$x.id)
   $final=Open-Bound ([IO.Path]::Combine($x.custody,$x.id)) $true
   if($final.id -ne $id -or $final.acl -ne $x.object.acl){throw 'refused'}
   foreach($b in $x.binding){$v=Open-Bound $b.path;if($v.id -ne $b.id -or $v.acl -ne $b.acl){throw 'refused'}}
  } elseif($x.action -ne 'check'){throw 'refused'}
  'true'
 }
} catch { [Console]::Error.Write('Directory publication refused');exit 1 } finally {foreach($h in $held){$h.Dispose()}}
