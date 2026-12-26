<?php
declare(strict_types=1);

namespace PenguLab;

use RuntimeException;

/** AI profiles and the message formats of the supported providers. */
final class AiHub
{
    public const BASES = [
        'ollama' => 'http://127.0.0.1:11434',
        'openai' => 'https://api.openai.com/v1',
        'anthropic' => 'https://api.anthropic.com/v1',
        'gemini' => 'https://generativelanguage.googleapis.com/v1beta/openai',
        'ionos' => 'https://openai.inference.de-txl.ionos.com/v1',
        'xai' => 'https://api.x.ai/v1',
    ];

    public static function profiles(array $ctx): array
    {
        $rows = $ctx['db']->pdo()->query("SELECT id,name,provider,base_url,model,max_tokens,timeout,live_ok,(secret_enc<>'') AS has_key FROM ops_ai_profiles ORDER BY name")->fetchAll();
        foreach ($rows as &$row) {
            $row['local'] = self::isLocal($row);
            $row['live_ok'] = $row['local'] || $row['live_ok'];
            $row['has_key'] = (bool)$row['has_key'];
        }
        return $rows;
    }

    /** Data for a model in the home network never leaves it, so no consent is needed. */
    public static function isLocal(array $profile): bool
    {
        if ($profile['provider'] !== 'ollama') return false;
        $host = strtolower(trim((string)parse_url($profile['base_url'], PHP_URL_HOST), '[]'));
        if (filter_var($host, FILTER_VALIDATE_IP)) return !filter_var($host, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) || preg_match('/^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./', $host) === 1; // 100.64.0.0/10: Tailscale
        return !str_contains($host, '.') || preg_match('/\.(local|lan|home|internal|intern|localdomain|fritz\.box|home\.arpa|ts\.net|docker)$/', $host) === 1;
    }

    public static function save(array $ctx, array $in): string
    {
        $p = $ctx['db']->pdo();
        $id = trim((string)($in['id'] ?? '')) ?: Database::uuid('ai');
        if (self::busy($p, $id)) throw new RuntimeException('Mit diesem Profil läuft gerade eine Frage. Erst abwarten oder abbrechen.');
        $provider = (string)($in['provider'] ?? '');
        if (!isset(self::BASES[$provider])) throw new RuntimeException('Unbekannter KI-Anbieter.');
        $base = rtrim(trim((string)($in['base_url'] ?? '')), '/') ?: self::BASES[$provider];
        $url = parse_url($base);
        if (!$url || empty($url['host']) || isset($url['user']) || isset($url['pass']) || isset($url['query']) || isset($url['fragment']) || !in_array($url['scheme'] ?? '', $provider === 'ollama' ? ['http', 'https'] : ['https'], true)) throw new RuntimeException('Ungültige Basis-URL. Cloud-Anbieter benötigen HTTPS; Zugangsdaten separat eingeben.');
        $name = mb_substr(trim((string)($in['name'] ?? '')), 0, 100);
        $model = mb_substr(trim((string)($in['model'] ?? '')), 0, 200);
        if ($name === '') throw new RuntimeException('Profilname fehlt.');
        $q = $p->prepare('SELECT * FROM ops_ai_profiles WHERE id=?');
        $q->execute([$id]);
        $old = $q->fetch();
        $key = trim((string)($in['api_key'] ?? ''));
        if (preg_match('/[\r\n]/', $key)) throw new RuntimeException('Ungültiger API-Key.');
        // Never forward an old credential to a newly selected destination. The same goes for the consent.
        $same = $old && $old['provider'] === $provider && $old['base_url'] === $base;
        $enc = $same ? $old['secret_enc'] : '';
        if ($key !== '') $enc = $ctx['secrets']->encrypt(['api_key' => $key]);
        if (!empty($in['clear_key'])) $enc = '';
        if ($provider !== 'ollama' && $enc === '') throw new RuntimeException('API-Key erforderlich. Bei geändertem Anbieter oder URL erneut eingeben.');
        $p->prepare('INSERT INTO ops_ai_profiles(id,name,provider,base_url,model,secret_enc,max_tokens,timeout,live_ok) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,provider=excluded.provider,base_url=excluded.base_url,model=excluded.model,secret_enc=excluded.secret_enc,max_tokens=excluded.max_tokens,timeout=excluded.timeout,live_ok=excluded.live_ok')
            ->execute([$id, $name, $provider, $base, $model, $enc, max(256, min(16384, (int)($in['max_tokens'] ?? 4096))), max(30, min(900, (int)($in['timeout'] ?? 300))), $same ? (int)$old['live_ok'] : 0]);
        return $id;
    }

    public static function delete(array $ctx, string $id): void
    {
        $p = $ctx['db']->pdo();
        if (self::busy($p, $id)) throw new RuntimeException('Mit diesem Profil läuft gerade eine Frage. Erst abwarten oder abbrechen.');
        $q = $p->prepare('DELETE FROM ops_ai_profiles WHERE id=?');
        $q->execute([$id]);
        if (!$q->rowCount()) throw new RuntimeException('KI-Profil nicht gefunden.');
    }

    private static function busy(\PDO $p, string $id): bool
    {
        $q = $p->prepare("SELECT COUNT(*) FROM ops_messages m JOIN ops_chats c ON c.id=m.chat_id WHERE c.profile_id=? AND m.status IN ('queued','running')");
        $q->execute([$id]);
        return (int)$q->fetchColumn() > 0;
    }

    /** Includes the decrypted key; only for requests to the provider. */
    public static function profile(array $ctx, string $id): array
    {
        $q = $ctx['db']->pdo()->prepare('SELECT * FROM ops_ai_profiles WHERE id=?');
        $q->execute([$id]);
        $row = $q->fetch();
        if (!$row) throw new RuntimeException('KI-Profil nicht gefunden.');
        $row['api_key'] = $ctx['secrets']->decrypt($row['secret_enc'])['api_key'] ?? '';
        unset($row['secret_enc']);
        return $row;
    }

    public static function models(array $ctx, string $id): array
    {
        $profile = self::profile($ctx, $id);
        $data = self::request(['url' => $profile['base_url'] . ($profile['provider'] === 'ollama' ? '/api/tags' : '/models'), 'headers' => self::headers($profile), 'body' => null], 30);
        $models = [];
        foreach (($data[$profile['provider'] === 'ollama' ? 'models' : 'data'] ?? []) as $model) {
            $name = $model['id'] ?? $model['name'] ?? null;
            // Gemini lists models with a prefix that the chat endpoint accepts as well, but nobody types it.
            if (is_string($name)) $models[] = $profile['provider'] === 'gemini' ? preg_replace('~^models/~', '', $name) : $name;
        }
        sort($models);
        return array_values(array_unique($models));
    }

    private static function headers(array $profile): array
    {
        $headers = ['Accept: application/json', 'Content-Type: application/json'];
        if ($profile['provider'] === 'anthropic') { $headers[] = 'x-api-key: ' . $profile['api_key']; $headers[] = 'anthropic-version: 2023-06-01'; }
        elseif (($profile['api_key'] ?? '') !== '') $headers[] = 'Authorization: Bearer ' . $profile['api_key'];
        return $headers;
    }

    /**
     * Builds the request for a provider from a neutral conversation.
     * Entries: ['user'=>text] | ['assistant'=>text] | ['raw'=>assistant message with tool calls] | ['results'=>[['id','name','text']]]
     * @param array $tools empty: the provider gets no tools; $final: tools exist, but must not be used any more
     */
    public static function specification(array $profile, string $system, array $conversation, array $tools = [], bool $final = false): array
    {
        $provider = $profile['provider'];
        $max = (int)$profile['max_tokens'];
        $messages = [];
        foreach ($conversation as $entry) {
            if (isset($entry['user'])) $messages[] = ['role' => 'user', 'content' => $entry['user']];
            elseif (isset($entry['assistant'])) $messages[] = ['role' => 'assistant', 'content' => $entry['assistant']];
            elseif (isset($entry['raw'])) $messages[] = $entry['raw'];
            elseif (isset($entry['results'])) {
                if ($provider === 'anthropic') $messages[] = ['role' => 'user', 'content' => array_map(static fn($r): array => ['type' => 'tool_result', 'tool_use_id' => $r['id'], 'content' => $r['text']], $entry['results'])];
                else foreach ($entry['results'] as $r) $messages[] = $provider === 'ollama' ? ['role' => 'tool', 'tool_name' => $r['name'], 'content' => $r['text']] : ['role' => 'tool', 'tool_call_id' => $r['id'], 'content' => $r['text']];
            }
        }
        $body = ['model' => $profile['model']];
        if ($provider === 'anthropic') {
            $path = '/messages';
            $body += ['system' => $system, 'messages' => $messages, 'max_tokens' => $max];
            if ($tools) {
                $body['tools'] = array_map(static fn($t): array => ['name' => $t['name'], 'description' => $t['description'], 'input_schema' => $t['schema']], array_values($tools));
                if ($final) $body['tool_choice'] = ['type' => 'none'];
            }
        } else {
            $path = $provider === 'ollama' ? '/api/chat' : '/chat/completions';
            $body['messages'] = array_merge([['role' => 'system', 'content' => $system]], $messages);
            if ($tools && !($final && $provider === 'ollama')) {
                $body['tools'] = array_map(static fn($t): array => ['type' => 'function', 'function' => ['name' => $t['name'], 'description' => $t['description'], 'parameters' => $t['schema']]], array_values($tools));
                if ($final) $body['tool_choice'] = 'none';
            }
            if ($provider === 'ollama') {
                $body['stream'] = false;
                // Ollama silently drops the beginning when the context is too small, so size it to the content.
                $need = (int)ceil(strlen(json_encode([$body['messages'], $body['tools'] ?? []], JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE)) / 2.8) + $max;
                $body['options'] = ['num_predict' => $max, 'num_ctx' => max(8192, min(32768, (int)ceil($need / 4096) * 4096)), 'temperature' => 0.2];
            } elseif ($provider === 'openai') $body['max_completion_tokens'] = $max;
            else $body['max_tokens'] = $max;
        }
        return ['url' => $profile['base_url'] . $path, 'headers' => self::headers($profile), 'body' => $body];
    }

    /** @return array{text:string,calls:list<array{id:string,name:string,args:array}>,raw:array,usage:array{in:int,out:int},truncated:bool} */
    public static function parse(string $provider, array $data): array
    {
        $calls = [];
        $text = '';
        if ($provider === 'anthropic') {
            $content = is_array($data['content'] ?? null) ? $data['content'] : [];
            foreach ($content as &$block) {
                if (($block['type'] ?? '') === 'text') $text .= ($text !== '' ? "\n" : '') . $block['text'];
                if (($block['type'] ?? '') === 'tool_use') {
                    $calls[] = ['id' => (string)$block['id'], 'name' => (string)$block['name'], 'args' => (array)($block['input'] ?? [])];
                    $block['input'] = (object)($block['input'] ?? []);
                }
            }
            unset($block);
            $raw = ['role' => 'assistant', 'content' => $content];
            $usage = ['in' => (int)($data['usage']['input_tokens'] ?? 0), 'out' => (int)($data['usage']['output_tokens'] ?? 0)];
            $stop = $data['stop_reason'] ?? '';
        } else {
            $message = $provider === 'ollama' ? ($data['message'] ?? []) : ($data['choices'][0]['message'] ?? []);
            $content = $message['content'] ?? '';
            if (is_array($content)) $content = implode("\n", array_column($content, 'text'));
            $text = (string)$content;
            $raw = array_intersect_key($message, array_flip(['content', 'tool_calls', 'thinking', 'reasoning_content'])) + ['content' => ''];
            foreach (is_array($message['tool_calls'] ?? null) ? $message['tool_calls'] : [] as $i => $call) {
                $args = $call['function']['arguments'] ?? [];
                if (is_string($args)) $args = json_decode($args, true);
                $args = is_array($args) ? $args : [];
                $calls[] = ['id' => (string)($call['id'] ?? 'call_' . $i), 'name' => (string)($call['function']['name'] ?? ''), 'args' => $args];
                if ($provider === 'ollama') $raw['tool_calls'][$i]['function']['arguments'] = (object)$args;
                elseif (($call['function']['arguments'] ?? '') === '') $raw['tool_calls'][$i]['function']['arguments'] = '{}';
            }
            $raw = ['role' => 'assistant'] + $raw;
            $usage = $provider === 'ollama' ? ['in' => (int)($data['prompt_eval_count'] ?? 0), 'out' => (int)($data['eval_count'] ?? 0)] : ['in' => (int)($data['usage']['prompt_tokens'] ?? 0), 'out' => (int)($data['usage']['completion_tokens'] ?? 0)];
            $stop = $provider === 'ollama' ? ($data['done_reason'] ?? '') : ($data['choices'][0]['finish_reason'] ?? '');
        }
        // Reasoning models print their thoughts first; an unfinished block means there is no answer yet.
        $text = trim((string)preg_replace(['~<think(?:ing)?>.*?</think(?:ing)?>~is', '~^.*?</think(?:ing)?>~is', '~<think(?:ing)?>.*$~is'], '', $text));
        return ['text' => $text, 'calls' => $calls, 'raw' => $raw, 'usage' => $usage, 'truncated' => in_array($stop, ['length', 'max_tokens'], true)];
    }

    /** @throws AiHttpException with the HTTP status when the provider refuses the request */
    public static function request(array $spec, int $timeout, ?callable $cancel = null): array
    {
        $ch = curl_init($spec['url']);
        $raw = '';
        $overflow = false;
        curl_setopt_array($ch, [
            CURLOPT_HTTPHEADER => $spec['headers'], CURLOPT_FOLLOWLOCATION => false, CURLOPT_CONNECTTIMEOUT => 10, CURLOPT_TIMEOUT => $timeout,
            CURLOPT_SSL_VERIFYPEER => true, CURLOPT_SSL_VERIFYHOST => 2, CURLOPT_NOPROGRESS => false,
            CURLOPT_WRITEFUNCTION => static function ($ch, string $chunk) use (&$raw, &$overflow): int { if (strlen($raw) + strlen($chunk) > 4194304) { $overflow = true; return 0; } $raw .= $chunk; return strlen($chunk); },
            CURLOPT_XFERINFOFUNCTION => static function () use ($cancel): int { return $cancel && $cancel() ? 1 : 0; },
        ]);
        if ($spec['body'] !== null) {
            curl_setopt($ch, CURLOPT_POST, true);
            curl_setopt($ch, CURLOPT_POSTFIELDS, json_encode($spec['body'], JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE));
        }
        $ok = curl_exec($ch);
        $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
        $errno = curl_errno($ch);
        curl_close($ch);
        if ($cancel && $cancel()) throw new RuntimeException('Abgebrochen.');
        if ($overflow) throw new RuntimeException('Die Antwort des Anbieters ist zu groß.');
        if ($ok === false) throw new RuntimeException($errno === 28 ? 'Zeitlimit erreicht. Ein kleineres Modell wählen oder das Zeitlimit im KI-Profil erhöhen.' : 'KI-Anbieter nicht erreichbar. Adresse und Erreichbarkeit aus dem Container prüfen.');
        $data = json_decode($raw, true);
        if ($status < 200 || $status >= 300) {
            $detail = $data['error']['message'] ?? $data['error'] ?? $data[0]['error']['message'] ?? '';
            $hint = match (true) { $status === 401, $status === 403 => 'API-Key oder Berechtigung prüfen.', $status === 404 => 'Modell oder Adresse prüfen.', $status === 429 => 'Kontingent oder Anfragelimit erreicht.', $status >= 500 => 'Der Anbieter hat gerade ein Problem.', default => '' };
            throw new AiHttpException(trim("KI-Anbieter meldet HTTP $status. $hint " . mb_substr((string)OpsTools::scrub(is_string($detail) ? $detail : ''), 0, 240)), $status);
        }
        if (!is_array($data)) throw new RuntimeException('Der KI-Anbieter liefert kein gültiges JSON. Adresse prüfen.');
        return $data;
    }
}
