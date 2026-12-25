FROM php:8.3-cli-alpine

WORKDIR /app

RUN apk add --no-cache \
      curl-dev \
      libxml2-dev \
      libzip-dev \
      libsodium-dev \
      oniguruma-dev \
      sqlite-dev \
      su-exec \
      nmap \
    && docker-php-ext-install -j"$(nproc)" \
      curl \
      mbstring \
      pdo_sqlite \
      zip \
      simplexml \
      sodium

COPY . /app

RUN printf "upload_max_filesize=8M\npost_max_size=10M\nmax_file_uploads=5\n" > /usr/local/etc/php/conf.d/pengulab-uploads.ini

RUN addgroup -S pengulab \
    && adduser -S -G pengulab pengulab \
    && mkdir -p /app/data \
    && chown -R pengulab:pengulab /app/data \
    && if [ -f /app/apps.json ]; then chown pengulab:pengulab /app/apps.json; fi \
    && chmod +x /app/docker-entrypoint.sh

ENV PENGULAB_DATA_DIR=/app/data
# Keep a slow status request from blocking every other API action (Linux CLI server).
ENV PHP_CLI_SERVER_WORKERS=4

EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD php -r '$s=@file_get_contents("http://127.0.0.1:8080/"); exit($s===false?1:0);'

ENTRYPOINT ["/app/docker-entrypoint.sh"]
CMD ["php", "-S", "0.0.0.0:8080", "-t", "/app", "/app/router.php"]
