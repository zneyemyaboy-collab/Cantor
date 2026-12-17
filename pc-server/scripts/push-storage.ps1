param(
 [Parameter(Mandatory=$true)][ValidateSet('protect','unprotect')][string]$Mode
)
$ErrorActionPreference='Stop'
Add-Type -AssemblyName System.Security
if (-not [Console]::IsInputRedirected -or -not [Console]::IsOutputRedirected) {exit 2}
$inputBytes=$null
try {
  $bytes=New-Object IO.MemoryStream
  [Console]::OpenStandardInput().CopyTo($bytes)
  if ($bytes.Length -lt 1 -or $bytes.Length -gt 131072) {throw "Invalid input size"}
  $inputBytes=$bytes.ToArray()
  $bytes.Dispose()
  $scope=[Security.Cryptography.DataProtectionScope]::CurrentUser
  $purpose=[Text.Encoding]::UTF8.GetBytes('cantor/harmony-push/v1')
  if($Mode -eq 'protect'){
    $out=[Security.Cryptography.ProtectedData]::Protect($inputBytes,$purpose,$scope)
  }else{
    $out=[Security.Cryptography.ProtectedData]::Unprotect($inputBytes,$purpose,$scope)
  }
  $stream=[Console]::OpenStandardOutput()
  $stream.Write($out,0,$out.Length)
  $stream.Flush()
} catch {
  [Console]::Error.WriteLine("Cantor private storage failure.")
  exit 1
} finally {
  if($null -ne $inputBytes){[Array]::Clear($inputBytes,0,$inputBytes.Length)}
  if($null -ne $out){[Array]::Clear($out,0,$out.Length)}
}
