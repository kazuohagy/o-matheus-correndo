// Enredo do jogo: todos os textos da história ficam aqui.

/** mostrado antes de começar (solo) e no lobby (multiplayer) */
export const PROLOGUE = [
  'O MatLouz viajou para o Peru atrás de uma flauta de pã que ninguém devia tocar. Nunca mais voltou.',
  'Você e seus amigos seguiram o rastro dele até um labirinto debaixo dos Andes. A entrada se fechou atrás de vocês. Lá no fundo, alguém está tocando flauta.',
  'É ele. Mas não é mais ele.',
];

export const OBJECTIVE =
  'Junte as 6 peças do ritual para prender o MatLouz de volta e abrir a Porta de Saída.';

/** nome de cada peça; o índice é o id do símbolo e segue os modelos 3D (lhama, flauta, totem) */
export const PIECES = [
  'Lhama de Ouro',
  'Flauta Rachada',
  'Totem da Montanha',
  'Lhama do Guardião',
  'Flauta do Silêncio',
  'Totem do Sol',
];

/** diário do MatLouz: a página N aparece na N-ésima peça coletada, em qualquer ordem de coleta */
export const DIARY = [
  'Dia 1. Achei a entrada! O pessoal não vai acreditar. Tem uma flauta em cima de um altar, com seis peças em volta.',
  'Dia 2. Toquei a flauta só uma vez. A porta sumiu. Alguma coisa no escuro tocou a mesma música de volta.',
  'Dia 5. Achei um poncho e um gorro no chão. Estava frio, então vesti. Agora não consigo mais tirar.',
  'Dia 9. Entendi as seis peças. Elas prendiam o dono da flauta aqui dentro. Fui eu que tirei tudo do lugar.',
  'Dia ?. A flauta toca sozinha, e minhas pernas correm sozinhas. Se meus amigos vierem, não vou conseguir parar.',
  'Última página. Se você está lendo isto, junte as seis peças e me prenda aqui. Não me espere. CORRE.',
];

export const RAGE = 'O ritual está funcionando! De raiva, o MatLouz virou DUENDE!';
export const RITUAL_DONE = 'RITUAL COMPLETO! A PORTA ABRIU, E ELE ESTÁ EM FÚRIA MÁXIMA! CORRE!';

export const RITUAL_DONE_COOP = 'RITUAL COMPLETO! ELE ESTÁ EM FÚRIA MÁXIMA! REÚNAM TODOS NA PORTA!';
export const DOOR_OPENED_COOP = 'A PORTA ABRIU! SAIAM TODOS!';

// ---------------------------------------------------------------- co-op
/** peças que só saem do lugar com duas pessoas segurando E juntas (os totens) */
export const DUO_PIECES = [2, 5];
export const MIN_COOP_PLAYERS = 2;

// ---------------------------------------------------------------- cena de abertura
/** falas da abertura: segundo em que cada uma começa */
export const INTRO_LINES: { at: number; text: string }[] = [
  { at: 0.3, text: 'O MatLouz foi ao Peru atrás de uma flauta proibida. Nunca mais voltou.' },
  { at: 5.6, text: 'Os amigos seguiram o rastro dele até aqui embaixo. E a entrada se fechou.' },
  { at: 11, text: 'Alguém está tocando flauta...' },
  { at: 14, text: 'É ele. Mas não é mais ele.' },
];
export const INTRO_SECS = 17;

// ---------------------------------------------------------------- lembrança jogável (ao pegar a primeira peça)
export const FLASHBACK = {
  corrida: {
    card: 'UMA LEMBRANÇA DO MATLOUZ',
    caption: 'Rio de Janeiro. A turma estava gravando um vlog, indo pro bondinho. O Matheus vinha lá atrás.',
    shout: 'Ó o Matheus correndo!',
    jason: 'Jason: Ó o Matheus correndo!',
    chase: 'Do nada. Ninguém sabe por quê.',
    arrived: 'Ele ficou lá na frente, como se nada tivesse acontecido.',
    hint: 'FILMA ELE! Segure W + Shift · A e D desviam dos cocos',
  },
  bondinho: {
    card: 'O BONDINHO',
    caption: 'Lá em cima, o Matheus ouviu uma flauta. Ninguém mais ouviu.',
    hint: 'O vento está forte! A e D equilibram a cabine',
  },
  muro: {
    card: 'O MURO GIGANTE',
    caption: 'Outro dia, a flauta tocou de novo. Vinha de trás do muro de uma casa abandonada.',
    hint: 'Segure W para chegar ao muro',
    jumped: 'E o Matheus pulou! O muro inteiro! Ninguém acredita até hoje.',
    after: 'Segure W para chegar à porta da casa',
  },
  altar: {
    card: 'ANOS DEPOIS...',
    caption: 'Peru. Era a mesma flauta do bondinho e da casa abandonada.',
    after: 'A porta sumiu. E ali, onde não tinha nada, apareceu um poncho.',
    hint: 'Segure W para chegar ao altar',
  },
  fim: 'Serviu direitinho.',
};
export const WAITING_MEMORY = 'Os outros ainda estão na lembrança...';

// ---------------------------------------------------------------- bilhetes e fotos nas paredes
export const NOTES = [
  'Se achar este bilhete, volte. A saída fecha quando você ouve a música.',
  'Ele não enxerga bem no escuro. Desligue a lanterna quando a flauta chegar perto.',
  'Não corra perto dele! Ele escuta os passos antes de ver a gente.',
  'Hoje eu chamei o nome dele. Ele parou, olhou para mim e quase sorriu. Depois a flauta tocou.',
  'Contei as voltas do corredor. São diferentes toda vez que eu acordo.',
  'Quanto mais peças a gente junta, mais rápido ele fica. O dono da flauta está com medo.',
];
/** só aparece no co-op */
export const NOTE_COOP = 'Os totens são pesados demais para um só. Precisa de duas pessoas, ao mesmo tempo. Não venha sozinho.';

export const PHOTO_CAPTIONS = {
  grupo: 'A turma toda, antes da viagem.',
  entrada: 'Achamos a entrada!',
  poncho: 'Ele disse que o poncho já estava lá.',
  duende: 'Última foto da câmera dele. Quem tirou?',
};

/** sussurros no escuro */
export const WHISPERS = ['Volta...', 'Não toca a flauta...', 'Ele está ouvindo...', 'Me ajuda...', 'Fica com a gente...', 'Atrás de você...'];

export interface Ending {
  title: string;
  text: string;
}

export function ending(win: boolean, leftBehind: number): Ending {
  if (!win)
    return {
      title: 'O MATLOUZ TE PEGOU',
      text: 'O ritual falhou. As peças voltaram para o escuro, e a flauta tocou mais uma vez. Agora ela espera os próximos amigos.',
    };
  if (leftBehind > 0)
    return {
      title: 'VOCÊ ESCAPOU... MAS NEM TODOS',
      text: 'O ritual se fechou e prendeu o MatLouz, junto com quem ficou para trás. Lá embaixo, agora toca mais de uma flauta.',
    };
  return {
    title: 'O RITUAL FOI CUMPRIDO',
    text: 'A porta se fechou com o MatLouz do lado de dentro. Antes do silêncio, ele parou de correr e fez um joinha. Então a flauta tocou, bem baixinho.',
  };
}
