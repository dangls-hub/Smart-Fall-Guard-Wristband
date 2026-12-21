param(
    [string]$CppCompiler = 'g++',
    [string]$ArduinoCli,
    [switch]$SkipArduino
)

$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'SmartFallGuard'
$hostTests = Join-Path $PSScriptRoot 'tests/host'
$workspace = Join-Path $env:TEMP ('sfg-verify-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $workspace | Out-Null

function Get-Library($Name, $Repo, $Tag) {
    $location = Join-Path $env:TEMP $Name
    if (!(Test-Path -LiteralPath (Join-Path $location 'library.properties'))) {
        git clone --depth 1 --branch $Tag $Repo $location
        if ($LASTEXITCODE -ne 0) { throw "Could not obtain $Name" }
    }
    return $location
}

$json = Get-Library 'sfg-ArduinoJson-7.4.3' 'https://github.com/bblanchon/ArduinoJson.git' 'v7.4.3'
$binary = Join-Path $workspace 'test.exe'
$cppArguments = @(
    '-std=c++17', '-Wall', '-Wextra', '-Werror',
    '-I', (Join-Path $json 'src'), '-I', (Join-Path $hostTests 'fakes'), '-I', $source,
    (Join-Path $hostTests 'check_firmware.cpp'), (Join-Path $source 'fall_detection.cpp'),
    (Join-Path $source 'device_protocol.cpp'), (Join-Path $source 'offline_queue.cpp'),
    '-o', $binary
)
& $CppCompiler @cppArguments
if ($LASTEXITCODE -ne 0) { throw 'Native firmware compilation failed' }
& $binary $workspace
if ($LASTEXITCODE -ne 0) { throw 'Native firmware checks failed' }

if ($SkipArduino) { return }
if (!$ArduinoCli) {
    $command = Get-Command arduino-cli -ErrorAction SilentlyContinue
    $ArduinoCli = if ($command) { $command.Source } else {
        Join-Path $env:ProgramFiles 'Arduino IDE/resources/app/lib/backend/resources/arduino-cli.exe'
    }
}
if (!(Test-Path -LiteralPath $ArduinoCli)) {
    throw 'Pass the path to Arduino CLI with -ArduinoCli. ESP8266 Core 3.1.2 is required.'
}
$mqtt = Get-Library 'sfg-espMqttClient-v1.7.3' 'https://github.com/bertmelis/espMqttClient.git' 'v1.7.3'
$async = Get-Library 'sfg-ESPAsyncTCP-v2.0.0' 'https://github.com/ESP32Async/ESPAsyncTCP.git' 'v2.0.0'
$compilerArguments = @('compile','--fqbn','esp8266:esp8266:d1_mini','--warnings','all',
    '--library',$json,'--library',$mqtt,'--library',$async)
foreach ($sketch in @('tests/i2c_scanner', 'tests/wifi_test', 'SmartFallGuard')) {
    & $ArduinoCli @compilerArguments (Join-Path $PSScriptRoot $sketch)
    if ($LASTEXITCODE -ne 0) { throw "Arduino build failed for $sketch" }
}
