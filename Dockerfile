# IQDM Global Wollying — landing page da gravação do 1º Fórum Internacional
FROM nginx:1.27-alpine

COPY nginx/default.conf /etc/nginx/conf.d/default.conf
COPY nginx/security-headers.conf /etc/nginx/snippets/security-headers.conf
COPY site/ /usr/share/nginx/html/

# Ponto de montagem do volume persistente de mídia (configurado no Coolify, não faz parte da imagem)
RUN mkdir -p /srv/media && chmod 755 /srv/media

EXPOSE 80
HEALTHCHECK --interval=30s --timeout=3s --retries=3 CMD wget -qO- http://127.0.0.1/healthz || exit 1
