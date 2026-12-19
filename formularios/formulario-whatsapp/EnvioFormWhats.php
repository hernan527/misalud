<?php
/**
 * Envía un WhatsApp de bienvenida a quien completa el formulario, vía WAHA.
 * Config por variables de entorno del contenedor php: WAHA_URL, WAHA_API_KEY, WAHA_SESSION.
 * Responde JSON {"resp": "success"|"error", ...} (lo espera scripts.js).
 */
header('Content-Type: application/json; charset=utf-8');

function responder($ok, $detalle = '') {
    echo json_encode(['resp' => $ok ? 'success' : 'error', 'detalle' => $detalle]);
    exit;
}

if ($_SERVER['REQUEST_METHOD'] !== 'POST') {
    http_response_code(405);
    responder(false, 'metodo no permitido');
}

// Límite simple por IP: 3 envíos por hora
$ip = $_SERVER['REMOTE_ADDR'] ?? 'desconocida';
$archivoLimite = sys_get_temp_dir() . '/waha_' . md5($ip);
$envios = array_filter(
    (array) json_decode(@file_get_contents($archivoLimite) ?: '[]', true),
    fn($t) => $t > time() - 3600
);
if (count($envios) >= 3) {
    http_response_code(429);
    responder(false, 'demasiados intentos');
}

// Datos del formulario
$nombre   = mb_substr(trim(strip_tags($_POST['nome'] ?? '')), 0, 40) ?: 'Cliente';
$prefijo  = ltrim(preg_replace('/\D/', '', $_POST['Prefijo'] ?? ''), '0');
$telefono = preg_replace('/\D/', '', $_POST['telefone'] ?? '');
if (strpos($telefono, '15') === 0 && strlen($prefijo . $telefono) === 12) {
    $telefono = substr($telefono, 2); // quitar el 15 de celular
}

// Celular argentino: 549 + característica + número = 13 dígitos
$numero = '549' . $prefijo . $telefono;
if (strlen($prefijo) < 2 || strlen($numero) !== 13) {
    responder(false, 'telefono invalido');
}

$wahaUrl = rtrim(getenv('WAHA_URL') ?: 'http://waha2_waha:3000', '/');
$apiKey  = getenv('WAHA_API_KEY') ?: '';
$session = getenv('WAHA_SESSION') ?: 'default';

function waha($metodo, $url, $apiKey, $body = null) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT        => 15,
        CURLOPT_CUSTOMREQUEST  => $metodo,
        CURLOPT_HTTPHEADER     => ['Content-Type: application/json', 'X-Api-Key: ' . $apiKey],
    ]);
    if ($body !== null) {
        curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($body));
    }
    $respuesta = curl_exec($ch);
    $codigo = curl_getinfo($ch, CURLINFO_HTTP_CODE);
    curl_close($ch);
    return [$codigo, json_decode($respuesta ?: 'null', true)];
}

// Verificar que el número tenga WhatsApp y obtener el chatId correcto
[$codigo, $existe] = waha('GET', "$wahaUrl/api/contacts/check-exists?" . http_build_query([
    'phone' => $numero, 'session' => $session,
]), $apiKey);
if ($codigo !== 200 || empty($existe['numberExists'])) {
    responder(false, 'el numero no tiene whatsapp');
}

[$codigo, $envio] = waha('POST', "$wahaUrl/api/sendText", $apiKey, [
    'session' => $session,
    'chatId'  => $existe['chatId'] ?? "$numero@c.us",
    'text'    => "Hola {$nombre}, gracias por cotizar con nosotros.",
]);
if ($codigo < 200 || $codigo >= 300) {
    error_log("WAHA sendText fallo ($codigo): " . json_encode($envio));
    responder(false, 'no se pudo enviar');
}

$envios[] = time();
@file_put_contents($archivoLimite, json_encode(array_values($envios)));
responder(true);
