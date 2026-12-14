# IQDM Global Wollying: landing page da gravação do Fórum

Página institucional que publica a gravação completa do 1º Fórum Internacional pelo Reconhecimento e Conscientização do Wollying (29/11/2026), realizado pelo Instituto Quais de Mim Você Procura (IQDM).

- Domínio: https://institutoquaisdemim.tech
- Stack: HTML, CSS e JavaScript sem framework, servidos por Nginx (container `nginx:1.27-alpine`), publicado pelo Coolify.
- Sem banco de dados, sem build de front-end e sem dependências de runtime. O hls.js só é baixado se um dia a origem configurada for HLS.

## Estrutura

```
Dockerfile                 imagem Nginx com o site
nginx/default.conf         servidor, cache, /media/ com Range requests e download
nginx/security-headers.conf
site/                      tudo o que é público
  index.html
  config.json              configuração padrão do vídeo: "em breve"
  assets/css/style.css
  assets/js/player.js      player próprio (retomada, velocidade, tela cheia, erros)
  assets/img/              artes oficiais otimizadas (WebP/JPG)
tools/dev-server.mjs       servidor local de teste (imita o Nginx, com Range)
_originais/                artes recebidas (fora do Git e da imagem)
_teste-local/              vídeos de teste (fora do Git e da imagem)
```

## Como o vídeo entra sem reconstruir a aplicação

O player lê a configuração em tempo de execução, nesta ordem:

1. `/media/config.json`, que fica no volume persistente do Coolify montado em `/srv/media`;
2. `/config.json`, que vem dentro da imagem e mantém o estado "em breve".

O vídeo, a versão para download e o `config.json` definitivo ficam no volume `/srv/media`. Nada disso entra no repositório nem na imagem Docker.

### Volume no Coolify

Na aplicação, em **Persistent Storage**, crie um volume:

- Nome: `iqdm-forum-media`
- Destination path: `/srv/media`

O volume pertence só a esta aplicação.

### Segunda etapa: publicar o vídeo definitivo

1. **Analisar o arquivo** (duração, codec, bitrate, resolução e posição do `moov`):
   ```
   ffprobe -v error -show_format -show_streams arquivo.mp4
   ```
   Para reprodução direta no navegador, o ideal é MP4 com H.264 e AAC e com `moov` no início (*faststart*). Se o `moov` estiver no fim, basta remuxar, sem recodificar:
   ```
   ffmpeg -i original.mp4 -c copy -movflags +faststart forum-wollying-2026.mp4
   ```
   Recodificação (por exemplo, para 720p, a fim de reduzir tráfego) é uma decisão à parte e não deve rodar na VPS compartilhada sem autorização.
2. **Transferir** para o volume com retomada em caso de queda (por exemplo `rsync --partial --progress` via SSH, ou `rclone` direto do Google Drive) e **conferir a integridade** com `sha256sum` na origem e no destino.
3. **Criar `/srv/media/config.json`**:
   ```json
   {
     "status": "disponivel",
     "video": {
       "mp4": "/media/forum-wollying-2026.mp4",
       "hls": "",
       "duracaoSegundos": 50040
     },
     "download": {
       "url": "/media/forum-wollying-2026.mp4?download=1",
       "nomeArquivo": "Forum-Internacional-Wollying-IQDM-2026.mp4",
       "tamanhoBytes": 0,
       "formato": "MP4"
     }
   }
   ```
   Preencha `duracaoSegundos` e `tamanhoBytes` com os valores reais medidos. O botão mostra formato, duração e tamanho a partir deles.
4. Recarregar a página. Não precisa de deploy: o Nginx entrega `/media/config.json` sem cache.
5. Testar a reprodução no início, no meio e perto do fim, além do download (resposta `206 Partial Content` com `Content-Range`).

Para HLS: coloque a playlist e os segmentos em `/srv/media/hls/` e preencha `"hls": "/media/hls/index.m3u8"`. O Safari reproduz nativamente; os outros navegadores carregam o hls.js sob demanda. O MP4 continua servindo como arquivo de download.

Se o vídeo ficar em outro host (armazenamento de objetos, CDN), use URLs `https://` completas em `mp4`, `hls` e `url`. A CSP já libera mídia `https:`.

## Teste local

```
node tools/dev-server.mjs 5173
```

Abra http://localhost:5173. Sem `_teste-local/config.json`, a página fica em "em breve". Para testar o player, renomeie `_teste-local/config.disponivel.json` para `config.json` (ele aponta para um vídeo de teste de 13 h em baixa resolução).

## Atalhos do player

Espaço ou K: reproduzir e pausar · J ou ←: voltar 10 s · L ou →: avançar 10 s · Page Up/Down na barra: 5 min · M: áudio · F: tela cheia. A posição fica salva no navegador (`localStorage`) e a página oferece continuar de onde a pessoa parou.
