FROM composer:2 AS deps
RUN mkdir -p /deps/phpmailer \
 && composer require -d /deps/phpmailer --no-interaction --no-progress phpmailer/phpmailer:^7.5

FROM php:8.4-fpm
RUN docker-php-ext-install pdo_mysql mysqli \
 && cp "$PHP_INI_DIR/php.ini-production" "$PHP_INI_DIR/php.ini" \
 && echo "clear_env = no" >> /usr/local/etc/php-fpm.d/www.conf
COPY . /var/www/html/
# Ruta que esperan los formularios: ../../lib/PHPMailer/vendor/autoload.php
COPY --from=deps /deps/phpmailer /var/www/html/lib/PHPMailer
RUN rm -rf /var/www/html/deploy && chown -R www-data:www-data /var/www/html
