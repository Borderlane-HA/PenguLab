<?php
declare(strict_types=1);

namespace PenguLab;

use RuntimeException;

/** Small RFC 6455 client for request/response APIs such as Home Assistant's. */
final class WebSocketClient
{
    private const MAX_MESSAGE = 16777216;
    /** @var resource */
    private $socket;
    private string $buffer = '';
    private float $deadline;

    public function __construct(string $url, bool $verifyTls = true, int $timeout = 15)
    {
        $p = parse_url($url);
        $scheme = strtolower((string)($p['scheme'] ?? ''));
        if (!in_array($scheme, ['ws', 'wss', 'http', 'https'], true) || empty($p['host'])) throw new RuntimeException('Ungültige WebSocket-Adresse.');
        $tls = in_array($scheme, ['wss', 'https'], true);
        $port = (int)($p['port'] ?? ($tls ? 443 : 80));
        $host = $p['host'];
        $this->deadline = microtime(true) + $timeout;
        $context = stream_context_create(['ssl' => ['verify_peer' => $verifyTls, 'verify_peer_name' => $verifyTls, 'allow_self_signed' => !$verifyTls, 'SNI_enabled' => true, 'peer_name' => trim($host, '[]')]]);
        $socket = @stream_socket_client(($tls ? 'tls' : 'tcp') . "://$host:$port", $errno, $error, min(5, $timeout), STREAM_CLIENT_CONNECT, $context);
        if (!$socket) throw new RuntimeException('WebSocket-Verbindung fehlgeschlagen' . ($error !== '' ? ': ' . $error : '.'));
        $this->socket = $socket;
        $key = base64_encode(random_bytes(16));
        $default = $tls ? 443 : 80;
        $path = ($p['path'] ?? '/') . (isset($p['query']) ? '?' . $p['query'] : '');
        $this->write("GET $path HTTP/1.1\r\nHost: $host" . ($port !== $default ? ":$port" : '') . "\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: $key\r\nSec-WebSocket-Version: 13\r\nUser-Agent: " . HttpClient::userAgent() . "\r\n\r\n");
        while (!str_contains($this->buffer, "\r\n\r\n")) { $this->fill(); if (strlen($this->buffer) > 65536) throw new RuntimeException('Ungültige WebSocket-Antwort.'); }
        [$head, $this->buffer] = explode("\r\n\r\n", $this->buffer, 2);
        if (!preg_match('~^HTTP/1\.1 101 ~', $head)) throw new RuntimeException('WebSocket abgelehnt: ' . mb_substr(strtok($head, "\r\n"), 0, 80));
        $accept = base64_encode(sha1($key . '258EAFA5-E914-47DA-95CA-C5AB0DC85B11', true));
        if (!preg_match('~^Sec-WebSocket-Accept:\s*' . preg_quote($accept, '~') . '\s*$~mi', $head)) throw new RuntimeException('Ungültige WebSocket-Bestätigung.');
    }

    public function __destruct() { $this->close(); }

    public function close(): void
    {
        if (is_resource($this->socket)) { try { $this->frame('', 0x8); } catch (\Throwable) {} fclose($this->socket); }
    }

    public function send(string $text): void { $this->frame($text, 0x1); }

    public function receive(): string
    {
        $message = '';
        while (true) {
            $head = $this->read(2);
            $first = ord($head[0]); $second = ord($head[1]);
            $length = $second & 0x7f;
            if ($length === 126) $length = unpack('n', $this->read(2))[1];
            elseif ($length === 127) $length = unpack('J', $this->read(8))[1];
            if ($length < 0 || $length + strlen($message) > self::MAX_MESSAGE) throw new RuntimeException('WebSocket-Antwort ist zu groß.');
            $mask = ($second & 0x80) ? $this->read(4) : '';
            $data = $length ? $this->read($length) : '';
            if ($mask !== '') $data ^= str_pad('', $length, $mask);
            $opcode = $first & 0x0f;
            if ($opcode === 0x8) throw new RuntimeException('WebSocket wurde geschlossen.');
            if ($opcode === 0x9) { $this->frame($data, 0xA); continue; }
            if ($opcode === 0xA) continue;
            $message .= $data;
            if ($first & 0x80) return $message;
        }
    }

    private function frame(string $data, int $opcode): void
    {
        $length = strlen($data);
        $head = chr(0x80 | $opcode) . ($length < 126 ? chr(0x80 | $length) : ($length < 65536 ? chr(0xfe) . pack('n', $length) : chr(0xff) . pack('J', $length)));
        $mask = random_bytes(4);
        $this->write($head . $mask . ($length ? $data ^ str_pad('', $length, $mask) : ''));
    }

    private function write(string $data): void
    {
        while ($data !== '') {
            $n = @fwrite($this->socket, $data);
            if (!$n || microtime(true) > $this->deadline) throw new RuntimeException('WebSocket-Verbindung unterbrochen.');
            $data = substr($data, $n);
        }
    }

    private function read(int $length): string
    {
        while (strlen($this->buffer) < $length) $this->fill();
        $data = substr($this->buffer, 0, $length);
        $this->buffer = substr($this->buffer, $length);
        return $data;
    }

    private function fill(): void
    {
        $left = $this->deadline - microtime(true);
        if ($left <= 0) throw new RuntimeException('Zeitüberschreitung bei der WebSocket-Verbindung.');
        stream_set_timeout($this->socket, (int)$left, (int)(($left - (int)$left) * 1000000));
        $data = @fread($this->socket, 65536);
        if ($data === false || $data === '') {
            if (feof($this->socket) || stream_get_meta_data($this->socket)['timed_out']) throw new RuntimeException('WebSocket-Verbindung unterbrochen.');
            return;
        }
        $this->buffer .= $data;
    }
}
