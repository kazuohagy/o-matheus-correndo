# Ó o Matheus Correndo — Foge do MatLouz 🦙🎶

Jogo de terror 3D em primeira pessoa para navegador, feito com **React + TypeScript + Three.js + Vite**.
O MatLouz sumiu no Peru, e você e seus amigos foram atrás dele. Junte as **6 peças do ritual** para prendê-lo de volta
e abrir a **Porta de Saída** antes que ele (com poncho, chullo e flauta de pã) te pegue.

## História

O MatLouz tocou uma flauta de pã proibida num labirinto debaixo dos Andes e virou a coisa que caça quem entra lá.
Cada peça do ritual revela uma página do diário dele. Quando o ritual começa a funcionar, ele vira duende de raiva.
São três finais: todos escapam, alguém fica para trás ou ninguém escapa.

A história é contada pelo cenário: uma cena de abertura de 17 s (Espaço pula), bilhetes e fotos nas paredes (E para ver),
sussurros, a flauta ao longe e o diário narrado. A primeira peça abre uma **lembrança jogável** do MatLouz (no Rio, pela câmera do vlog, ele sai
correndo do nada até o bondinho, equilibra a cabine, pula o muro da casa abandonada e, anos depois, acha o altar no Peru); o MatLouz espera todos terminarem. Ao jogar de novo, a abertura e a lembrança não repetem. Todos os textos ficam em `src/game/story.ts`.

## Como rodar

```bash
npm install
npm run dev      # abre http://localhost:5173
npm run build    # build de produção em dist/
```

Não precisa configurar nenhum asset manualmente.

## Modos

- **Solo**: sozinho ou com 1 a 5 **bots aliados**, que exploram o mapa, coletam símbolos, fogem do MatLouz e revivem quem cair.
- **Multiplayer cooperativo P2P (2 a 6)**: WebRTC via [PeerJS](https://peerjs.com/), usando o servidor de sinalização público e
  gratuito (nada de servidor pago). Clique em **Criar sala**, copie o link `?sala=XXXX` e mande para os amigos.
  O host controla o MatLouz e a partida. Quem cai vira espectador e pode ser **revivido** por um aliado que segure **E** perto dele.

### Regras do co-op

- A partida só começa com pelo menos 2 jogadores na sala.
- Os 2 **totens** (com anéis vermelhos) só saem com duas pessoas segurando **E** juntas. Se só uma estiver de pé, ela consegue sozinha.
- Com as 6 peças, a **Porta de Saída** só abre quando todos os que estão de pé se reúnem nela. Quem está caído não conta.

## Controles

| Tecla | Ação |
| --- | --- |
| WASD / setas | andar |
| Mouse | olhar (Pointer Lock: clique na tela) |
| Shift | correr (gasta estamina) |
| F | ligar/desligar lanterna (desligada, o MatLouz te vê de mais perto) |
| E | pegar peça / ver bilhete ou foto / segurar para puxar totem ou reviver aliado |
| Espaço | pular a abertura |
| M | mudo |
| Q (segurar e soltar) | **Kamehameha**, só no modo invencível |
| T | **Super Saiyajin** liga/desliga, só no modo invencível |

No menu e no lobby há o botão **🛡️ Modo Invencível**: o MatLouz continua te perseguindo, mas quando encosta ele fica tonto e é empurrado para trás, sem te pegar. No multiplayer cada jogador escolhe o seu.

### Poderes (só no modo invencível)

- **Kamehameha (Q)**: segure para carregar uma bola de energia azul entre as mãos (carga máxima em 2 s) e solte para disparar o feixe.
  Quanto maior a carga, mais longo e forte o disparo. O feixe arremessa o MatLouz e o deixa atordoado. Recarga de 5 s.
- **Super Saiyajin (T)**: transformação com grito, tremor e clarão. A onda de choque empurra o MatLouz se ele estiver perto.
  Transformado, você ganha aura dourada, corre 40% mais rápido, tem estamina infinita, carrega mais rápido e dispara um Kamehameha maior (recarga de 2,5 s).
- No multiplayer os outros jogadores veem o seu feixe e a sua aura.
- O som é procedural e a voz usa o sintetizador do navegador. Para usar áudios próprios, coloque em `public/audio/`
  (a pasta está no `.gitignore`, então não vai para o repositório):
  - `kamehameha.mp3`: tocado ao soltar o poder;
  - `kamehameha-carga.mp3`: tocado ao começar a carregar (opcional);
  - `super-saiyajin.mp3`: tocado na transformação.

## Mecânicas

- **"Ó o Matheus correndo!"**: quando o MatLouz avista alguém, a tela pisca em vermelho, o coração acelera, ouve-se a flauta de pã distorcida e o alerta falado em pt-BR (SpeechSynthesis).
- Ele patrulha, **ouve quem corre** e persegue quem vê primeiro ou está mais perto. Use curvas, salas e atalhos para despistar.
- Cada símbolo coletado deixa o MatLouz mais rápido, com mais alcance de visão, a lanterna piscando mais e a neblina mais vermelha.
  Com 5 símbolos (3 no Pesadelo) ele vira a **forma duende**. No 6º entra em **fúria máxima** e a Porta de Saída se abre.
- Se ele te pegar: **jumpscare** com a foto, flash, tremor de câmera e guincho de flauta.
- Dificuldades **Normal** e **Pesadelo**.
- Áudio **100% procedural** (Web Audio API): drone, vento, batimentos, passos, melodia andina original de flauta de pã.

## Gráficos

No menu há **Gráficos: Alto / Baixo** (fica salvo no navegador).

| | Alto | Baixo |
| --- | --- | --- |
| Texturas PBR fotográficas (cor, relevo, oclusão, rugosidade) | ✅ | ✅ |
| Vigas, rodapés, batentes, objetos, teias, mantas, poças, velas | ✅ | ✅ |
| Luz real das velas próximas | 4 | 2 |
| Sombras da lanterna | ✅ | ❌ |
| Oclusão ambiente (SSAO) | ✅ | ❌ |
| Neblina volumétrica no feixe da lanterna | 28 passos | 12 passos |
| Bloom, granulação, vinheta, aberração cromática, correção de cor | ✅ | ✅ |
| Antialiasing (SMAA) | ✅ | ❌ |

Texturas e objetos vêm do [Poly Haven](https://polyhaven.com) (CC0, domínio público); a lista está em
[public/assets/CREDITS.md](public/assets/CREDITS.md). Para baixar e converter de novo: `node scripts/download-assets.mjs`.
O pós-processamento fica em `src/game/postfx.ts` e o cenário em `src/game/environment.ts`.

## Modelos 3D do MatLouz

### Modelo animado (Mixamo)

`public/models/matlouz-peruano.glb` é o MatLouz peruano riggado no Mixamo, com 4 animações:
`Run` (perseguição), `SlowRun` (patrulha), `StartWalking` (pose parada) e `Jump`
(pulo ao começar a perseguição e comemoração quando pega alguém). O ritmo das pernas acompanha a velocidade dele.

Ele foi gerado a partir dos FBX do Mixamo (`Run.fbx`, `Slow Run.fbx`, `Start Walking.fbx`,
`Standing Jump Running To Run Forward.fbx`, cerca de 99 MB cada) pelo script `scripts/fbx-to-glb.py`, que roda no Blender e junta tudo num `.glb`,
reduzindo a malha de 1,5 milhão para cerca de 300 mil triângulos e as texturas para 2048 px.
Depois o [glTF-Transform](https://gltf-transform.dev/) comprime a geometria (meshopt) e as texturas (WebP),
e o arquivo final fica com cerca de 3,9 MB. Reduzir mais a malha deforma o mapa de textura desse modelo gerado por IA
(o rosto fica manchado), por isso a redução é moderada. Para refazer com novos FBX na pasta Downloads:

```bash
npm run converter-fbx
```

O deslocamento embutido nas animações (root motion) é removido ao carregar, porque quem move o MatLouz é o jogo.
A forma duende (fúria) usa `public/models/matlouz-duende.glb`, feito do mesmo jeito (com a Capoeira do Mixamo como comemoração). Sem esse arquivo, o jogo volta ao modelo em Three.js com a foto.

### Fotos e geração automática

As fotos de referência ficam em `referencias/` (e são servidas a partir de `public/refs/`):

- `IMG_2053.PNG`: MatLouz peruano (poncho com lhamas, chullo, flauta de pã), a forma de perseguição.
- `IMG_1970.JPG`: MatLouz duende (fantasia verde, gravata borboleta, suspensório, joinha), a forma de fúria e o jumpscare.

Antes de `npm run dev` e `npm run build`, o script `scripts/generate-models.mjs` roda sozinho:

- Se existir `MESHY_API_KEY` ou `TRIPO_API_KEY` (no ambiente ou num arquivo `.env`), ele envia as duas fotos para a API de
  imagem-para-3D, espera e salva `public/models/matlouz-peruano.glb` e `public/models/matlouz-duende.glb`, que o jogo carrega com `GLTFLoader`.
- Sem chave, ou se a API falhar, o jogo usa o **fallback em Three.js**: um personagem articulado (pernas, braços, cabeça)
  com as duas fotos reais aplicadas como textura (rosto, poncho, gorro, camisa), e o jumpscare usa a foto `IMG_1970`.

Para forçar a geração de novo: `npm run gerar-modelos`.

## Estrutura

```
src/
  App.tsx            menu, lobby, HUD, jumpscare, telas de resultado
  game/Game.ts       cena, loop, IA do MatLouz, bots, regras, sincronização
  game/maze.ts       labirinto procedural com seed (salas, atalhos, becos), colisão, BFS
  game/character.ts  modelos do MatLouz (GLB ou fallback com fotos)
  game/audio.ts      áudio procedural
  game/story.ts      enredo: prólogo, peças do ritual, diário e finais
  game/intro.ts      cena de abertura
  game/flashback.ts  lembrança jogável
  game/clues.ts      bilhetes e fotos nas paredes
  game/net.ts        multiplayer P2P (PeerJS)
  game/powers.ts     efeitos do Kamehameha e da aura Super Saiyajin
  game/postfx.ts     pós-processamento (SSAO, neblina volumétrica, bloom, granulação)
  game/avatars.ts    bonecos dos outros jogadores/bots com lanterna e nome
  game/textures.ts   texturas procedurais e recortes das fotos
scripts/generate-models.mjs  geração automática dos .glb
```
