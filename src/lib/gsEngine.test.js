import assert from 'node:assert/strict';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import { BadmintonEngine, CATEGORIAS, getKnockoutRoundTitle } from './gsEngine.js';
import { APPS_SCRIPT_CODE } from './appsScriptBackendCode.js';

test('usa la URL activa de Apps Script como valor predeterminado', () => {
  const instance = new BadmintonEngine();

  assert.equal(
    instance.getWebAppUrl(),
    'https://script.google.com/macros/s/AKfycbzNIFK5sHB55p19NWY0LY2dtLub4oN2uxYzSDwVaSYOHwme-NvHVjbM22FlS09WwK_XLg/exec'
  );
});

test('actualiza las URL predeterminadas anteriores guardadas en el navegador', () => {
  const previousStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  try {
    for (const previousUrl of [
      'https://script.google.com/macros/s/AKfycbwO7ymkNJwgNTNUdKUTriF1Qmybv7YHdNIEe5EYCIvxu93giSIOrAHV7EpaO3TGh5kYUg/exec',
      'https://script.google.com/macros/s/AKfycbx6L87RELjMMqXSsqspBFKOFLeAmgmvoLn87AfgE67k6T4SFYixfxIHM4wNOzs1X-4aDw/exec',
      'https://script.google.com/macros/s/AKfycbzGMQlzE-e-vyUOL73hZ4OL8KA4CRBb1d7rUBu0df4uxWOLyq9t4Ws6l_LdK_PNgVlNzw/exec',
      'https://script.google.com/macros/s/AKfycbzIZxijx_DRPCR7ycYnKSSO2kugZCzBgvimcJ09N-a5HKel5xqHMt9d_wWWyl1-smkOEQ/exec',
      'https://script.google.com/macros/s/AKfycbw7rsu5xrVT06FlpZHgilAA8NZ3UkN_v1J2Id1ynHnmsEgKMy8-9meMdEq6zg1BUb2oEQ/exec',
      'https://script.google.com/macros/s/AKfycbw07qlmfatAryNZix_7qDC5rih5QOzYGXkg9i2FcAgt2DvmedJv7QcEit4kQEo4VSVyKg/exec',
      'https://script.google.com/macros/s/AKfycbygLCq-7tFGb-BHrPphKAWIovEAGSIxyZZ8FU8qVRsNZ7bP71sgUvzRzwwbmy3L48Smdg/exec',
      'https://script.google.com/macros/s/AKfycbysnoQzxhKUgpapokCJqSx78pIIJOyxqLGxpwAEKBHWQn15v904lEwez90a_cg-W0ENWw/exec'
    ]) {
      const storage = new Map([['liga_badminton_script_url', previousUrl]]);
      Object.defineProperty(globalThis, 'localStorage', {
        configurable: true,
        value: {
          getItem: key => storage.get(key) || null,
          setItem: (key, value) => storage.set(key, value)
        }
      });

      const instance = new BadmintonEngine();
      const activeUrl = 'https://script.google.com/macros/s/AKfycbzNIFK5sHB55p19NWY0LY2dtLub4oN2uxYzSDwVaSYOHwme-NvHVjbM22FlS09WwK_XLg/exec';

      assert.equal(instance.getWebAppUrl(), activeUrl);
      assert.equal(storage.get('liga_badminton_script_url'), activeUrl);
    }
  } finally {
    if (previousStorage) {
      Object.defineProperty(globalThis, 'localStorage', previousStorage);
    } else {
      delete globalThis.localStorage;
    }
  }
});

test('verifica que una jornada rotativa se haya persistido en Google Sheets', async () => {
  const instance = new BadmintonEngine();
  instance.saveState = () => {};
  instance.remoteRevision = 'revision-inicial';
  const calls = [];
  instance.callRemote = async action => {
    calls.push(action);
    if (action === 'crearJornada') return { id: 'J20261030' };
    if (action === 'getJornadas') {
      return [{ id: 'J20261030', parejasRotativas: true }];
    }
    throw new Error(`Acción inesperada: ${action}`);
  };

  await instance.crearJornada({
    fecha: '2026-10-30',
    modalidad: 'Dobles mixtos',
    formato: 'UNO',
    puntosSet: 15,
    parejasRotativas: true
  });

  assert.deepEqual(calls, ['crearJornada', 'getJornadas']);
  assert.equal(instance.localChangesPending, false);
});

test('marca como pendiente una jornada rotativa si Google Sheets no devuelve la marca', async () => {
  const instance = new BadmintonEngine();
  instance.saveState = () => {};
  instance.remoteRevision = 'revision-inicial';
  instance.callRemote = async action => action === 'crearJornada'
    ? { id: 'J20261030' }
    : [{ id: 'J20261030', parejasRotativas: false }];

  await assert.rejects(
    instance.crearJornada({
      fecha: '2026-10-30',
      modalidad: 'Dobles mixtos',
      formato: 'UNO',
      puntosSet: 15,
      parejasRotativas: true
    }),
    /no devolvió la marca de parejas rotativas/
  );

  assert.equal(instance.localChangesPending, true);
  assert.equal(instance.lastSyncStatus, 'remote-error');
});

function createEngine({
  formato = 'UNO',
  desde = '',
  ganarPor2 = false,
  puntosSet = 15,
  sistema = 'GRUPOS'
} = {}) {
  const instance = new BadmintonEngine();
  instance.saveState = () => {};
  instance.jornadas = [{
    id: 'J1',
    fecha: '2026-10-18',
    formato,
    desde,
    ganarPor2,
    puntosSet
  }];
  instance.competiciones['J1_IM-A'] = { sistema };
  instance.callRemote = async action => action === 'getJornadas'
    ? instance.jornadas
    : ({ revision: 'revision-test' });
  instance.syncAllToSheets = async data => {
    instance.lastSyncedSnapshot = data;
    instance.remoteRevision = 'revision-updated';
    instance.localChangesPending = false;
    return { revision: instance.remoteRevision };
  };
  instance.persistBracketMatches = async () => ({ created: 1, updated: 0 });
  return instance;
}

test('avanza una eliminatoria de 65 participantes desde ronda de 128 hasta la final', async () => {
  const instance = createEngine({ formato: 'MIXTO', desde: 'Eliminatoria', sistema: 'ELIM' });
  instance.remoteRevision = 'revision-base';
  const inscritos = Array.from({ length: 65 }, (_, index) => ({
    id: String(index + 1), ids: [String(index + 1)], nombres: [`Jugador ${index + 1}`]
  }));
  instance.inscritos['J1_IM-A'] = inscritos;
  const seeds = instance.distributeKnockoutByes(inscritos.map(player => player.id));
  instance.partidos = instance.generateKnockout(instance.jornadas[0], 'IM-A', seeds, inscritos);
  assert.ok(instance.partidos.every(match => match.ronda === 'Ronda de 128'));
  for (const round of ['Ronda de 128', 'Ronda de 64', 'Dieciseisavos', 'Octavos', 'Cuartos', 'Semifinal', 'Final']) {
    const matches = instance.partidos.filter(match => match.ronda === round && match.estado === 'Pendiente');
    assert.ok(matches.length, `No se generaron partidos para ${round}`);
    for (const match of matches) await instance.guardarResultado(match.id, [[15, 5], [15, 6]]);
  }
  assert.equal(instance.partidos.filter(match => match.ronda === 'Final' && match.estado === 'Jugado').length, 1);
});

test('permite decidir quién clasifica cuando un empate cruza el corte del grupo', async () => {
  const instance = createEngine({ sistema: 'GRUPOS' });
  instance.competiciones['J1_IM-A'].clasifican = 1;
  instance.inscritos['J1_IM-A'] = ['1', '2', '3'].map(id => ({
    id, ids: [id], nombres: [`Jugador ${id}`]
  }));
  instance.getCompeticionDetalle = () => ({
    competicion: instance.competiciones['J1_IM-A'],
    todosGruposTerminados: true,
    clasificacion: {
      A: [{ id: '1', nombre: 'Jugador 1', posicion: 1 }, { id: '2', nombre: 'Jugador 2', posicion: 1 }],
      B: [{ id: '3', nombre: 'Jugador 3', posicion: 1 }]
    }
  });
  assert.deepEqual(instance.getQualifiedGroupEntries('J1', 'IM-A').map(entry => entry.id), ['1', '3']);
  assert.throws(() => instance.getQualifiedGroupEntries('J1', 'IM-A', [{ grupo: 'A', ids: [] }]), /exactamente 1/);
  const result = await instance.generarCuadroEliminatorio('J1', 'IM-A', {
    desempates: [{ grupo: 'A', ids: ['2'] }],
    metodoCruces: 'MANUAL',
    cruces: [['A:1', 'B:1']]
  });
  assert.deepEqual(result.partidos[0].idsA, ['2']);
  assert.deepEqual(result.partidos[0].idsB, ['3']);
});

test('avisa y conserva el cuadro local si la hoja no confirma su reemplazo', async () => {
  const instance = createEngine({ sistema: 'GRUPOS' });
  instance.competiciones['J1_IM-A'].clasifican = 1;
  instance.inscritos['J1_IM-A'] = ['1', '2'].map(id => ({
    id, ids: [id], nombres: [`Jugador ${id}`]
  }));
  const oldFinal = { id: 'old', jornada: 'J1', categoria: 'IM-A', ronda: 'Final' };
  instance.partidos = [oldFinal];
  instance.getCompeticionDetalle = () => ({
    competicion: instance.competiciones['J1_IM-A'], todosGruposTerminados: true,
    clasificacion: {
      A: [{ id: '1', nombre: 'Jugador 1', posicion: 1 }],
      B: [{ id: '2', nombre: 'Jugador 2', posicion: 1 }]
    }
  });
  instance.callRemote = async action => action === 'getAllData'
    ? { partidos: [oldFinal] } : { created: 1, replaced: 1 };
  await assert.rejects(instance.generarCuadroEliminatorio('J1', 'IM-A'), /no se pudo verificar el cuadro/i);
  assert.equal(instance.localChangesPending, true);
  assert.notEqual(instance.partidos[0].id, 'old');
});

test('si falla la sincronización de una corrección rotativa se conservan el marcador y la final', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.remoteRevision = 'revision-base';
  const group = {
    id: 'group', jornada: 'J1', categoria: 'IM-A', ronda: 'Fase de grupos', estado: 'Jugado',
    idsA: ['1'], idsB: ['2'], sets: [[15, 10]], ganador: 'A'
  };
  const final = {
    id: 'final', jornada: 'J1', categoria: 'IM-A', ronda: 'Final', estado: 'Jugado',
    idsA: ['1'], idsB: ['2'], sets: [[15, 9]], ganador: 'A'
  };
  instance.partidos = [group, final];
  instance.syncAllToSheets = async () => { throw new Error('conflicto remoto'); };
  await assert.rejects(instance.guardarResultado('group', [[15, 11]]), /conflicto remoto/);
  assert.deepEqual(group.sets, [[15, 10]]);
  assert.equal(instance.partidos.includes(final), true);
});

test('clasifica por grupo a todos los inscritos antes de disputar los partidos', () => {
  const instance = createEngine();
  const inscritos = ['1', '2', '3', '4'].map((id, index) => ({
    id,
    ids: [id],
    nombres: [`Jugador ${index + 1}`]
  }));
  const matches = [
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Pendiente', idsA: ['1'], idsB: ['2'], sets: [] },
    { ronda: 'Fase de grupos', grupo: 'B', estado: 'Pendiente', idsA: ['3'], idsB: ['4'], sets: [] }
  ];

  const standings = instance.calcClasificacion(inscritos, matches, { sistema: 'GRUPOS' });

  assert.deepEqual(Object.keys(standings).sort(), ['A', 'B']);
  assert.deepEqual(standings.A.map(row => row.id).sort(), ['1', '2']);
  assert.deepEqual(standings.B.map(row => row.id).sort(), ['3', '4']);
});

test('asigna la misma posición y puntuación de liga cuando las parejas empatan en todos los desempates', () => {
  const instance = createEngine();
  const inscritos = ['1', '2', '3', '4'].map((id, index) => ({
    id,
    ids: [id],
    nombres: [`Jugador ${index + 1}`]
  }));
  const matches = [
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['3'], sets: [[15, 10]] },
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Jugado', ganador: 'A', idsA: ['2'], idsB: ['4'], sets: [[15, 10]] }
  ];

  const standings = instance.calcClasificacion(inscritos, matches, { sistema: 'LIGA' }).A;
  const points = instance.calcularPuntosCompeticion({ sistema: 'LIGA' }, inscritos, matches);

  assert.deepEqual(standings.map(row => row.posicion), [1, 1, 2, 2]);
  assert.deepEqual(standings.map(row => points.get(row.id)), [100, 100, 85, 85]);
});

test('comparte puestos si coinciden los puntos, la diferencia de partidos y los puntos a favor', () => {
  const instance = createEngine();
  instance.jornadas = [{ id: 'J1', fecha: '2026-10-18' }];
  const stats = [
    {
      id: '1',
      nombre: 'Naila Rolo',
      sexo: 'F',
      categoria: 'A',
      participaciones: new Set(['DF']),
      porCategoriaJornada: { DF: { J1: 115 } },
      resultadosPorCategoria: { DF: { PG: 3, PP: 1, PF: 89, PC: 70 } }
    },
    {
      id: '2',
      nombre: 'Paula',
      sexo: 'F',
      categoria: 'A',
      participaciones: new Set(['DF']),
      porCategoriaJornada: { DF: { J1: 115 } },
      resultadosPorCategoria: { DF: { PG: 4, PP: 2, PF: 89, PC: 80 } }
    },
    {
      id: '3',
      nombre: 'Marta',
      sexo: 'F',
      categoria: 'A',
      participaciones: new Set(['DF']),
      porCategoriaJornada: { DF: { J1: 115 } },
      resultadosPorCategoria: { DF: { PG: 2, PP: 1, PF: 80, PC: 70 } }
    }
  ];

  const ranking = instance.buildRankingCategory(
    'DF',
    'DF',
    'F',
    Object.fromEntries(stats.map(player => [player.id, player]))
  ).jugadores;

  assert.deepEqual(ranking.map(player => player.pos), [1, 1, 2]);
});

test('el total del ranking suma solo las 3 mejores jornadas de cada jugador', () => {
  const instance = createEngine();
  instance.jornadas = ['J1', 'J2', 'J3', 'J4', 'J5'].map(id => ({ id, fecha: '2026-10-18' }));
  const player = (id, points) => ({
    id,
    nombre: `Jugador ${id}`,
    sexo: 'M',
    participaciones: new Set(['IM']),
    porCategoriaJornada: { IM: points },
    resultadosPorCategoria: { IM: { PG: 0, PP: 0, PF: 0, PC: 0 } }
  });
  const stats = {
    1: player('1', { J1: 100, J2: 20, J3: 85, J4: 75, J5: 30 }),
    2: player('2', { J2: 75 })
  };

  const [first, second] = instance.buildRankingCategory('IM', 'IM', 'M', stats).jugadores;
  assert.equal(first.total, 260);
  assert.deepEqual(first.mejoresIndices.sort(), [0, 2, 3]);
  assert.equal(second.total, 75);
});

test('agrupa en un solo ranking masculino las competiciones históricas A y B', () => {
  const instance = createEngine();
  instance.jornadas = [{ id: 'J1', fecha: '2026-10-18' }];
  instance.socios = [
    { id: '1', nombre: 'Jugador A1', apellidos: 'Prueba', sexo: 'M', categoria: 'A' },
    { id: '2', nombre: 'Jugador A2', apellidos: 'Prueba', sexo: 'M', categoria: 'A' },
    { id: '3', nombre: 'Jugador B1', apellidos: 'Prueba', sexo: 'M', categoria: 'B' },
    { id: '4', nombre: 'Jugador B2', apellidos: 'Prueba', sexo: 'M', categoria: 'B' }
  ];
  for (const [category, ids] of [['IM-A', ['1', '2']], ['IM-B', ['3', '4']]]) {
    const key = `J1_${category}`;
    instance.inscritos[key] = ids.map(id => ({
      id,
      ids: [id],
      nombres: [instance.socios.find(player => player.id === id).nombre]
    }));
    instance.competiciones[key] = { sistema: 'GRUPOS' };
    instance.partidos.push({
      id: category,
      jornada: 'J1',
      categoria: category,
      ronda: 'Fase de grupos',
      grupo: 'A',
      estado: 'Jugado',
      ganador: 'A',
      idsA: [ids[0]],
      idsB: [ids[1]],
      sets: [[15, 10]]
    });
  }

  const categories = instance.getRanking().temporadas[0].categorias;

  assert.deepEqual(Object.keys(categories), ['IM', 'IF', 'DM', 'DF', 'DX']);
  assert.deepEqual(
    categories.IM.jugadores.map(player => player.id).sort(),
    ['1', '2', '3', '4']
  );
});

test('ofrece las categorías individuales generales y permite sortear jugadores A y B juntos', async () => {
  const instance = createEngine();
  instance.jornadas[0].modalidad = 'Individual';
  instance.socios = [
    { id: '1', nombre: 'Jugador A1', apellidos: 'Prueba', sexo: 'M', categoria: 'A' },
    { id: '2', nombre: 'Jugador A2', apellidos: 'Prueba', sexo: 'M', categoria: 'A' },
    { id: '3', nombre: 'Jugador B1', apellidos: 'Prueba', sexo: 'M', categoria: 'B' },
    { id: '4', nombre: 'Jugador B2', apellidos: 'Prueba', sexo: 'M', categoria: 'B' }
  ];

  assert.deepEqual(CATEGORIAS.Individual, ['IM', 'IF']);
  for (const player of instance.socios) {
    await instance.anadirInscrito('J1', 'IM', [player.id]);
  }
  await instance.crearCompeticion('J1', 'IM', {
    sistema: 'GRUPOS',
    metodoAsignacion: 'ALEATORIO',
    grupos: [[], []]
  });

  const drawnPlayerIds = instance.partidos.flatMap(match => [...match.idsA, ...match.idsB]);
  assert.equal(new Set(drawnPlayerIds).size, 4);
  assert.deepEqual(drawnPlayerIds.sort(), ['1', '2', '3', '4']);
});

test('puntúa provisionalmente al resto mientras los finalistas están pendientes', () => {
  const instance = createEngine({ sistema: 'GRUPOS' });
  instance.socios = Array.from({ length: 8 }, (_, index) => ({
    id: String(index + 1),
    nombre: `Jugador ${index + 1}`,
    apellidos: 'Prueba',
    sexo: 'M',
    categoria: 'A'
  }));
  instance.inscritos['J1_IM-A'] = instance.socios.map(player => ({
    id: player.id,
    ids: [player.id],
    nombres: [`${player.nombre} ${player.apellidos}`]
  }));
  instance.competiciones['J1_IM-A'] = { sistema: 'GRUPOS' };
  instance.partidos = [
    { id: 'g1', jornada: 'J1', categoria: 'IM-A', ronda: 'Fase de grupos', estado: 'Jugado', ganador: 'A', idsA: ['3'], idsB: ['4'], sets: [[15, 10]] },
    { id: 'g2', jornada: 'J1', categoria: 'IM-A', ronda: 'Fase de grupos', estado: 'Jugado', ganador: 'A', idsA: ['3'], idsB: ['5'], sets: [[15, 10]] },
    { id: 'g3', jornada: 'J1', categoria: 'IM-A', ronda: 'Fase de grupos', estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['5'], sets: [[15, 10]] },
    { id: 'qf', jornada: 'J1', categoria: 'IM-A', ronda: 'Cuartos', estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['7'], sets: [[15, 10]] },
    { id: 'sf', jornada: 'J1', categoria: 'IM-A', ronda: 'Semifinal', estado: 'Jugado', ganador: 'B', idsA: ['1'], idsB: ['6'], sets: [[10, 15]] },
    { id: 'final', jornada: 'J1', categoria: 'IM-A', ronda: 'Final', estado: 'Pendiente', ganador: '', idsA: ['6'], idsB: ['2'], sets: [] }
  ];

  const getPoints = () => Object.fromEntries(
    instance.getRanking().temporadas[0].categorias.IM.jugadores
      .map(player => [player.id, player.pts[0]])
  );
  const pendingPoints = getPoints();
  assert.equal(pendingPoints['1'], 75);
  assert.equal(pendingPoints['2'], null);
  assert.equal(pendingPoints['6'], null);
  assert.equal(pendingPoints['3'], 65);
  assert.equal(pendingPoints['7'], 75);
  const pendingRanking = instance.getRanking().temporadas[0].categorias.IM;
  assert.deepEqual(pendingRanking.jugadores.find(player => player.id === '2').pendientesIndices, [0]);
  assert.equal(instance.getCompeticionDetalle('J1', 'IM-A').clasificacion['Sin grupo'].find(row => row.id === '2').pendiente, true);
  assert.equal(pendingRanking.provisional, true);

  instance.partidos.find(match => match.id === 'final').estado = 'Jugado';
  instance.partidos.find(match => match.id === 'final').ganador = 'A';
  const finalPoints = getPoints();
  assert.equal(finalPoints['6'], 100);
  assert.equal(finalPoints['2'], 85);
  assert.equal(finalPoints['1'], 75);
  assert.equal(finalPoints['7'], 75);
  assert.equal(finalPoints['3'], 65);
  assert.equal(finalPoints['8'], 65);
});

test('mantiene el total histórico de finalistas pendientes y puntúa al resto en dobles', () => {
  const instance = createEngine();
  instance.jornadas = [{ id: 'J1', fecha: '2026-10-18' }, { id: 'J2', fecha: '2026-10-25' }];
  instance.socios = Array.from({ length: 12 }, (_, i) => ({
    id: String(i + 1), nombre: `Jugador ${String(i + 1).padStart(2, '0')}`,
    apellidos: 'Prueba', sexo: 'M'
  }));
  const teams = Array.from({ length: 6 }, (_, i) => {
    const members = instance.socios.slice(i * 2, i * 2 + 2);
    return { id: members.map(player => player.id).join('+'),
      ids: members.map(player => player.id), nombres: members.map(player => player.nombre) };
  });
  instance.competiciones = { J1_DM: { sistema: 'LIGA' }, J2_DM: { sistema: 'GRUPOS' } };
  instance.inscritos = { J1_DM: teams.slice(0, 2), J2_DM: teams };
  const match = (jornada, ronda, a, b, estado = 'Jugado', ganador = 'A') => ({
    jornada, categoria: 'DM', ronda, grupo: 'A', estado, ganador,
    idsA: teams[a].ids, idsB: teams[b].ids, sets: estado === 'Jugado' ? [[15, 10]] : []
  });
  instance.partidos = [
    match('J1', 'Fase de grupos', 0, 1),
    match('J2', 'Fase de grupos', 0, 4), match('J2', 'Fase de grupos', 1, 5),
    match('J2', 'Semifinal', 0, 2), match('J2', 'Semifinal', 1, 3),
    match('J2', 'Final', 0, 1, 'Pendiente', '')
  ];
  const ranking = instance.getRanking().temporadas[0].categorias.DM;
  for (const id of teams[0].ids) {
    const player = ranking.jugadores.find(entry => entry.id === id);
    assert.deepEqual(player.pts, [100, null]);
    assert.deepEqual(player.pendientesIndices, [1]);
    assert.equal(player.total, 100);
    assert.deepEqual(player.mejoresIndices, [0]);
  }
  for (const id of teams[2].ids) {
    const player = ranking.jugadores.find(entry => entry.id === id);
    assert.equal(player.pts[1], 75);
    assert.deepEqual(player.pendientesIndices, []);
    assert.equal(player.total, 75);
  }
  for (const id of teams[4].ids) {
    assert.equal(ranking.jugadores.find(entry => entry.id === id).pts[1], 65);
  }
  instance.partidos[5].estado = 'Jugado';
  instance.partidos[5].ganador = 'A';
  instance.partidos[5].sets = [[15, 10]];
  const finalRanking = instance.getRanking().temporadas[0].categorias.DM;
  assert.equal(finalRanking.jugadores.find(entry => entry.id === '1').total, 200);
  assert.equal(finalRanking.jugadores.find(entry => entry.id === '3').total, 170);
  assert.equal(finalRanking.provisional, false);
});

test('mantiene pendientes los ganadores que esperan un cruce y puntúa eliminados', () => {
  const instance = createEngine();
  const inscritos = Array.from({ length: 8 }, (_, i) => ({
    id: String(i + 1), ids: [String(i + 1)], nombres: [`Jugador ${i + 1}`]
  }));
  const match = (ronda, a, b, estado, ganador = '') => ({
    ronda, estado, ganador, idsA: [a], idsB: [b], sets: estado === 'Jugado' ? [[15, 10]] : []
  });
  const matches = [
    match('Cuartos', '1', '5', 'Jugado', 'A'),
    match('Cuartos', '2', '6', 'Pendiente'),
    match('Cuartos', '3', '7', 'Jugado', 'A'),
    match('Cuartos', '4', '8', 'Jugado', 'A')
  ];
  const points = instance.calcularPuntosCompeticion({ sistema: 'ELIM' }, inscritos, matches);
  for (const id of ['1', '2', '3', '4', '6']) assert.equal(points.get(id), null);
  for (const id of ['5', '7', '8']) assert.equal(points.get(id), 65);
});

test('usa la clasificación parcial de grupos y marca únicamente los partidos pendientes', () => {
  const instance = createEngine();
  const inscritos = ['1', '2', '3', '4'].map(id => ({ id, ids: [id], nombres: [id] }));
  const matches = [
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['2'], sets: [[15, 10]] },
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Pendiente', ganador: '', idsA: ['1'], idsB: ['3'], sets: [] }
  ];
  const points = instance.calcularPuntosCompeticion({ sistema: 'GRUPOS', clasifican: 1 }, inscritos, matches);
  assert.equal(points.get('1'), null);
  assert.equal(points.get('3'), null);
  assert.equal(points.get('2'), 75);
  assert.equal(points.get('4'), 75);
});

test('marca clasificados de cada grupo pendientes hasta generar el cuadro', () => {
  const instance = createEngine();
  const inscritos = Array.from({ length: 8 }, (_, i) => ({
    id: String(i + 1), ids: [String(i + 1)], nombres: [`Jugador ${i + 1}`]
  }));
  instance.socios = inscritos.map(player => ({
    id: player.id, nombre: player.nombres[0], apellidos: 'Prueba', sexo: 'M'
  }));
  instance.inscritos['J1_IM-A'] = inscritos;
  instance.competiciones['J1_IM-A'].clasifican = 1;
  const matches = Array.from({ length: 4 }, (_, i) => ({
    jornada: 'J1', categoria: 'IM-A', ronda: 'Fase de grupos', grupo: String.fromCharCode(65 + i), estado: 'Jugado',
    ganador: 'A', idsA: [String(i * 2 + 1)], idsB: [String(i * 2 + 2)], sets: [[15, 10]]
  }));
  instance.partidos = matches;
  const points = instance.calcularPuntosCompeticion({ sistema: 'GRUPOS', clasifican: 1 }, inscritos, matches);
  for (const id of ['1', '3', '5', '7']) assert.equal(points.get(id), null);
  for (const id of ['2', '4', '6', '8']) assert.equal(points.get(id), 65);
  const ranking = instance.getRanking();
  assert.equal(ranking.provisional, true);
  assert.equal(ranking.temporadas[0].categorias.IM.provisional, true);
  assert.deepEqual(ranking.temporadas[0].categorias.IM.jugadores.find(player => player.id === '1').pendientesIndices, [0]);
});

test('marca pendientes los ganadores por bye que esperan la siguiente ronda', () => {
  const instance = createEngine();
  const inscritos = ['1', '2', '3'].map(id => ({ id, ids: [id], nombres: [id] }));
  const matches = [
    { ronda: 'Semifinal', estado: 'Bye', ganador: 'A', idsA: ['1'], idsB: [], sets: [] },
    { ronda: 'Semifinal', estado: 'Jugado', ganador: 'A', idsA: ['2'], idsB: ['3'], sets: [[15, 10]] }
  ];
  const points = instance.calcularPuntosCompeticion({ sistema: 'ELIM' }, inscritos, matches);
  assert.deepEqual(['1', '2', '3'].map(id => points.get(id)), [null, null, 75]);
});

test('detecta los cuatro finalistas mixtos rotativos antes de crear la final', () => {
  const instance = createEngine();
  instance.socios = Array.from({ length: 6 }, (_, i) => ({
    id: String(i + 1), nombre: `Jugador ${i + 1}`, apellidos: 'Prueba', sexo: i < 3 ? 'M' : 'F'
  }));
  const inscritos = instance.socios.map(player => ({ id: player.id, ids: [player.id], nombres: [player.nombre] }));
  const matches = [{
    categoria: 'DX', ronda: 'Fase de grupos', grupo: 'Ronda 1', estado: 'Jugado',
    ganador: 'A', idsA: ['1', '4'], idsB: ['2', '5'], sets: [[15, 10]]
  }];
  const points = instance.calcularPuntosCompeticion({ sistema: 'ROTATIVOS' }, inscritos, matches);
  assert.deepEqual(['1', '3', '4', '6'].map(id => points.get(id)), [null, null, null, null]);
  assert.deepEqual(['2', '5'].map(id => points.get(id)), [65, 65]);
});

test('excluye al comodín del ranking femenino y asigna los puntos de pareja a su compañera', () => {
  const instance = createEngine({ sistema: 'GRUPOS' });
  instance.socios = [
    { id: 'wildcard', nombre: 'Pedrito2', apellidos: 'Alonso', sexo: 'F' },
    { id: 'partner', nombre: 'Ana', apellidos: 'Prueba', sexo: 'F' },
    { id: 'other1', nombre: 'Bea', apellidos: 'Prueba', sexo: 'F' },
    { id: 'other2', nombre: 'Cris', apellidos: 'Prueba', sexo: 'F' }
  ];
  instance.inscritos['J1_DF'] = [
    { id: 'partner+wildcard', ids: ['wildcard', 'partner'], nombres: ['Pedrito2 Alonso', 'Ana Prueba'] },
    { id: 'other1+other2', ids: ['other1', 'other2'], nombres: ['Bea Prueba', 'Cris Prueba'] }
  ];
  instance.competiciones['J1_DF'] = { sistema: 'GRUPOS' };
  instance.partidos = [{
    id: 'df1',
    jornada: 'J1',
    categoria: 'DF',
    ronda: 'Fase de grupos',
    estado: 'Jugado',
    ganador: 'A',
    idsA: ['wildcard', 'partner'],
    nomA: ['Pedrito2 Alonso', 'Ana Prueba'],
    idsB: ['other1', 'other2'],
    nomB: ['Bea Prueba', 'Cris Prueba'],
    sets: [[15, 10]]
  }];

  const players = instance.getRanking().temporadas[0].categorias.DF.jugadores;

  assert.equal(players.some(player => player.id === 'wildcard'), false);
  assert.equal(players.find(player => player.id === 'partner').pts[0], null);
});

test('ignora puntos mixtos precalculados y calcula los de la competición terminada', () => {
  const instance = createEngine({ sistema: 'GRUPOS' });
  instance.remoteRevision = 'revision-base';
  instance.socios = [
    { id: 'm1', nombre: 'Mario', apellidos: 'Prueba', sexo: 'M' },
    { id: 'f1', nombre: 'Ana', apellidos: 'Prueba', sexo: 'F' },
    { id: 'm2', nombre: 'Luis', apellidos: 'Prueba', sexo: 'M' },
    { id: 'f2', nombre: 'Bea', apellidos: 'Prueba', sexo: 'F' }
  ];
  instance.competiciones['J1_DX'] = { sistema: 'LIGA', puntosPrecalculados: { m1: 61, f1: 83 } };
  instance.inscritos['J1_DX'] = [
    { id: 'm1+f1', ids: ['m1', 'f1'], nombres: ['Mario Prueba', 'Ana Prueba'] },
    { id: 'm2+f2', ids: ['m2', 'f2'], nombres: ['Luis Prueba', 'Bea Prueba'] }
  ];
  instance.partidos = [{
    id: 'dx1',
    jornada: 'J1',
    categoria: 'DX',
    ronda: 'Fase de grupos',
    estado: 'Jugado',
    ganador: 'A',
    idsA: ['m1', 'f1'],
    nomA: ['Mario Prueba', 'Ana Prueba'],
    idsB: ['m2', 'f2'],
    nomB: ['Luis Prueba', 'Bea Prueba'],
    sets: [[15, 10]]
  }];

  const players = instance.getRanking().temporadas[0].categorias.DX.jugadores;
  assert.equal(players.find(player => player.id === 'm1').pts[0], 100);
  assert.equal(players.find(player => player.id === 'f1').pts[0], 100);
  assert.equal(players.find(player => player.id === 'm2').pts[0], 85);
});

test('aplica todos los límites de bloques y desempates a una jornada de 36 jugadores', () => {
  const instance = createEngine();
  instance.socios = Array.from({ length: 36 }, (_, index) => ({
    id: String(index + 1), nombre: `Jugador ${String(index + 1).padStart(2, '0')}`,
    apellidos: 'Prueba', sexo: 'M'
  }));
  const inscritos = instance.socios.map(player => ({
    id: player.id, ids: [player.id], nombres: [player.nombre]
  }));
  instance.inscritos['J1_IM-A'] = inscritos;
  const match = (ronda, a, b, grupo = '') => ({
    jornada: 'J1', categoria: 'IM-A', ronda, grupo, estado: 'Jugado',
    ganador: 'A', idsA: [String(a)], idsB: [String(b)], sets: [[15, 10]]
  });
  instance.partidos = [
    ...Array.from({ length: 18 }, (_, i) => match('Fase de grupos', i * 2 + 1, i * 2 + 2, 'A')),
    match('Semifinal', 1, 3), match('Semifinal', 2, 4), match('Final', 1, 2)
  ];
  const points = instance.calcularPuntosCompeticion(instance.competiciones['J1_IM-A'], inscritos, instance.partidos);
  const expectedOrder = ['1', '2', '3', '4',
    ...Array.from({ length: 16 }, (_, i) => String(i * 2 + 5)),
    ...Array.from({ length: 16 }, (_, i) => String(i * 2 + 6))];
  assert.deepEqual(expectedOrder.map(id => points.get(id)), [
    100, 85, 75, 75,
    ...Array(4).fill(65), ...Array(10).fill(55), ...Array(18).fill(45)
  ]);
  const ranking = instance.getRanking().temporadas[0].categorias.IM.jugadores;
  assert.equal(ranking.find(player => player.id === '9').total, 65);
  assert.equal(instance.getCompeticionDetalle('J1', 'IM-A').clasificacion.A.find(row => row.id === '9').pts, 65);
});

test('aplica la escala en liga y marca pendientes solo a los jugadores con partidos pendientes', () => {
  const instance = createEngine();
  const inscritos = Array.from({ length: 34 }, (_, index) => ({
    id: String(index + 1), ids: [String(index + 1)], nombres: [`Jugador ${index + 1}`]
  }));
  const matches = [];
  inscritos.forEach((a, i) => inscritos.slice(i + 1).forEach(b => matches.push({
    ronda: 'Fase de grupos', grupo: 'Único', estado: 'Jugado', ganador: 'A',
    idsA: a.ids, idsB: b.ids, sets: [[15, 10]]
  })));
  const comp = { sistema: 'LIGA' };
  const points = instance.calcularPuntosCompeticion(comp, inscritos, matches);
  assert.deepEqual([1, 2, 3, 4, 5, 8, 9, 18, 19, 32, 33, 34].map(id => points.get(String(id))),
    [100, 85, 75, 75, 65, 65, 55, 55, 45, 45, 45, 45]);
  matches[0].estado = 'Pendiente';
  const partial = instance.calcularPuntosCompeticion(comp, inscritos, matches);
  assert.equal(partial.get('1'), null);
  assert.equal(partial.get('2'), null);
  assert.equal(partial.get('3'), 85);
  assert.equal(partial.size, 34);
});

test('clasifica parejas editadas usando sus integrantes actuales, incluso con identificadores no numéricos', () => {
  const instance = createEngine();
  const inscritos = [
    { id: 'pareja-original', ids: ['z', 'a'], nombres: ['Z', 'A'] },
    { id: 'otra-pareja', ids: ['y', 'b'], nombres: ['Y', 'B'] }
  ];
  const matches = [{
    ronda: 'Fase de grupos', grupo: 'Único', estado: 'Jugado', ganador: 'A',
    idsA: ['a', 'z'], idsB: ['b', 'y'], sets: [[15, 10]]
  }];
  const points = instance.calcularPuntosCompeticion({ sistema: 'LIGA' }, inscritos, matches);
  assert.deepEqual(['a', 'z', 'b', 'y'].map(id => points.get(id)), [100, 100, 85, 85]);
});

test('suma las tres mejores jornadas calculadas y excluye competiciones inacabadas', () => {
  const instance = createEngine();
  instance.jornadas = Array.from({ length: 5 }, (_, i) => ({ id: `J${i + 1}`, fecha: '2026-10-18' }));
  instance.socios = [
    { id: '1', nombre: 'Uno', apellidos: 'Prueba', sexo: 'M' },
    { id: '2', nombre: 'Dos', apellidos: 'Prueba', sexo: 'M' }
  ];
  instance.competiciones = {};
  instance.inscritos = {};
  instance.partidos = [];
  instance.jornadas.forEach((jornada, index) => {
    const key = `${jornada.id}_IM`;
    instance.competiciones[key] = { sistema: 'LIGA' };
    instance.inscritos[key] = instance.socios.map(player => ({
      id: player.id, ids: [player.id], nombres: [player.nombre]
    }));
    instance.partidos.push({
      jornada: jornada.id, categoria: 'IM', ronda: 'Fase de grupos', grupo: 'Único',
      estado: index === 4 ? 'Pendiente' : 'Jugado', ganador: index < 2 ? 'A' : 'B',
      idsA: ['1'], idsB: ['2'], sets: [[15, 10]]
    });
  });
  const ranking = instance.getRanking().temporadas[0].categorias.IM;
  const player = ranking.jugadores.find(entry => entry.id === '1');
  assert.deepEqual(player.pts, [100, 100, 85, 85, null]);
  assert.equal(player.total, 285);
  assert.equal(ranking.provisional, true);
});

test('aplica las mismas puntuaciones por pareja fija a todas las modalidades', () => {
  for (const category of ['IM', 'IF', 'DM', 'DF', 'DX']) {
    const instance = createEngine();
    instance.competiciones = { [`J1_${category}`]: { sistema: 'GRUPOS' } };
    const size = category.startsWith('D') ? 2 : 1;
    instance.socios = Array.from({ length: 8 * size }, (_, i) => ({
      id: String(i + 1), nombre: `Jugador ${i + 1}`, apellidos: 'Prueba',
      sexo: category === 'IF' || category === 'DF' ? 'F' : 'M'
    }));
    const inscritos = Array.from({ length: 8 }, (_, i) => {
      const members = instance.socios.slice(i * size, (i + 1) * size);
      return { id: members.map(player => player.id).join('+'), ids: members.map(player => player.id),
        nombres: members.map(player => player.nombre) };
    });
    instance.inscritos[`J1_${category}`] = inscritos;
    const match = (ronda, a, b) => ({
      jornada: 'J1', categoria: category, ronda, grupo: 'A', estado: 'Jugado', ganador: 'A',
      idsA: inscritos[a].ids, idsB: inscritos[b].ids, sets: [[15, 10]]
    });
    instance.partidos = [
      match('Fase de grupos', 4, 5), match('Fase de grupos', 6, 7),
      match('Semifinal', 0, 2), match('Semifinal', 1, 3), match('Final', 0, 1)
    ];
    const results = instance.getRanking().temporadas[0].categorias[category].jugadores;
    inscritos.forEach((participant, index) => participant.ids.forEach(id => {
      assert.equal(results.find(player => player.id === id).pts[0],
        index === 0 ? 100 : index === 1 ? 85 : index < 4 ? 75 : 65, `${category}: ${id}`);
    }));
  }
});

test('mantiene los puntos de ambos compañeros en los límites de los bloques', () => {
  const instance = createEngine();
  const inscritos = Array.from({ length: 20 }, (_, i) => ({
    id: `${i * 2 + 1}+${i * 2 + 2}`,
    ids: [String(i * 2 + 1), String(i * 2 + 2)],
    nombres: [`Jugador ${i * 2 + 1}`, `Jugador ${i * 2 + 2}`]
  }));
  const matches = [];
  inscritos.forEach((a, i) => inscritos.slice(i + 1).forEach(b => matches.push({
    ronda: 'Fase de grupos', grupo: 'Único', estado: 'Jugado', ganador: 'A',
    idsA: a.ids, idsB: b.ids, sets: [[15, 10]]
  })));
  const points = instance.calcularPuntosCompeticion({ sistema: 'LIGA' }, inscritos, matches);
  for (const [position, expected] of [[4, 75], [5, 65], [8, 65], [9, 55], [18, 55], [19, 45]]) {
    assert.deepEqual(inscritos[position - 1].ids.map(id => points.get(id)), [expected, expected]);
  }
});

test('en rotativos puntúa a ambas parejas finalistas y ordena al resto individualmente', () => {
  const instance = createEngine();
  const inscritos = Array.from({ length: 8 }, (_, index) => ({
    id: String(index + 1), ids: [String(index + 1)], nombres: [`Jugador ${index + 1}`]
  }));
  const matches = [{
    ronda: 'Fase de grupos', grupo: 'Ronda 1', estado: 'Jugado', ganador: 'A',
    idsA: ['5', '7'], idsB: ['6', '8'], sets: [[15, 10]]
  }, {
    ronda: 'Final', estado: 'Jugado', ganador: 'A',
    idsA: ['1', '2'], idsB: ['3', '4'], sets: [[15, 10]]
  }];
  const points = instance.calcularPuntosCompeticion({ sistema: 'ROTATIVOS' }, inscritos, matches);
  assert.deepEqual(inscritos.map(player => points.get(player.id)), [100, 100, 85, 85, 65, 65, 65, 65]);
  matches[1].estado = 'Pendiente';
  const pending = instance.calcularPuntosCompeticion({ sistema: 'ROTATIVOS' }, inscritos, matches);
  assert.deepEqual(inscritos.map(player => pending.get(player.id)), [null, null, null, null, 65, 65, 65, 65]);
});

test('asigna tercero y cuarto por clasificación cuando solo hay final', () => {
  const instance = createEngine();
  const inscritos = ['1', '2', '3', '4', '5'].map(id => ({ id, ids: [id], nombres: [id] }));
  const matches = [
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Jugado', ganador: 'A', idsA: ['4'], idsB: ['3'], sets: [[15, 10]] },
    { ronda: 'Final', estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['2'], sets: [[15, 10]] }
  ];
  const points = instance.calcularPuntosCompeticion({ sistema: 'GRUPOS' }, inscritos, matches);
  assert.deepEqual(['1', '2', '4', '5', '3'].map(id => points.get(id)), [100, 85, 75, 75, 65]);
  const beforeBracket = instance.calcularPuntosCompeticion({ sistema: 'GRUPOS', clasifican: 1 }, inscritos, matches.slice(0, 1));
  assert.equal(beforeBracket.get('4'), null);
  assert.equal(beforeBracket.get('3'), 65);
});

test('asigna puntos en eliminatoria directa al completar la final', () => {
  const instance = createEngine();
  const inscritos = ['1', '2', '3', '4', '5'].map(id => ({ id, ids: [id], nombres: [id] }));
  const match = (ronda, a, b) => ({
    ronda, estado: 'Jugado', ganador: 'A', idsA: [a], idsB: [b], sets: [[15, 10]]
  });
  const matches = [match('Cuartos', '1', '5'), match('Semifinal', '1', '3'),
    match('Semifinal', '2', '4'), match('Final', '1', '2')];
  const points = instance.calcularPuntosCompeticion({ sistema: 'ELIM' }, inscritos, matches);
  assert.deepEqual(inscritos.map(player => points.get(player.id)), [100, 85, 75, 75, 65]);
});

test('aplica el desempate de grupos documentado y mantiene el resultado provisional', () => {
  const instance = createEngine();
  const inscritos = [
    { id: '1', ids: ['1'], nombres: ['Zeta'] },
    { id: '2', ids: ['2'], nombres: ['Alpha'] },
    { id: '3', ids: ['3'], nombres: ['Beta'] }
  ];
  const matches = [
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['2'], sets: [[15, 10]] },
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Jugado', ganador: 'B', idsA: ['1'], idsB: ['3'], sets: [[10, 15]] },
    { ronda: 'Fase de grupos', grupo: 'A', estado: 'Jugado', ganador: 'A', idsA: ['2'], idsB: ['3'], sets: [[15, 10]] }
  ];

  const standings = instance.calcClasificacion(inscritos, matches, { sistema: 'GRUPOS' });

  assert.deepEqual(standings.A.map(row => row.nombre), ['Alpha', 'Beta', 'Zeta']);
});

test('valida el formato a un set y rechaza empates o puntuaciones incompletas', () => {
  const instance = createEngine();
  const match = { jornada: 'J1', ronda: 'Fase de grupos', estado: 'Pendiente', idsA: ['1'], idsB: ['2'] };

  assert.equal(instance.validateScore(match, [[15, 12]]), 'A');
  assert.throws(() => instance.validateScore(match, [[12, 12]]), /empatado/);
  assert.throws(() => instance.validateScore(match, [[15]]), /dos puntuaciones/);
  assert.throws(() => instance.validateScore(match, [[16, 14]]), /al llegar a 15/);
  assert.throws(() => instance.validateScore(match, [[15, 12], [15, 8]]), /un solo set/);
});

test('valida el mejor de tres sets y la regla de ganar por dos', () => {
  const instance = createEngine({ formato: 'TRES', ganarPor2: true });
  const match = { jornada: 'J1', ronda: 'Semifinal', estado: 'Pendiente', idsA: ['1'], idsB: ['2'] };

  assert.equal(instance.validateScore(match, [[17, 15], [15, 13]]), 'A');
  assert.throws(() => instance.validateScore(match, [[15, 14], [15, 13]]), /por al menos dos/);
  assert.throws(() => instance.validateScore(match, [[17, 15], [15, 13], [13, 15]]), /después de que un lado haya ganado dos/);
  assert.throws(() => instance.validateScore(match, [[17, 15]]), /al menos dos sets/);
});

test('valida un partido a 21 o a 7 puntos sin cambiar la jornada y lo refleja en getJornadas', () => {
  const instance = createEngine({ formato: 'UNO' });
  const match = { id: 'm1', jornada: 'J1', ronda: 'Final', estado: 'Pendiente', idsA: ['1'], idsB: ['2'] };

  assert.throws(() => instance.validateScore(match, [[21, 10]]), /al llegar a 15/);
  assert.equal(instance.validateScore({ ...match, puntosSet: 21 }, [[21, 10]]), 'A');
  assert.equal(instance.validateScore({ ...match, puntosSet: 7 }, [[3, 7]]), 'B');
  assert.throws(() => instance.validateScore({ ...match, puntosSet: 11 }, [[11, 3]]), /no es válida/);

  instance.partidos = [{ ...match, puntosSet: 21 }];
  assert.deepEqual(instance.getJornadas()[0].puntosSetPartidos, [21]);
  assert.equal(instance.jornadas[0].puntosSet, 15);
});

test('resuelve el formato mixto a partir de la ronda configurada', () => {
  const instance = createEngine({ formato: 'MIXTO', desde: 'Semifinal' });

  assert.equal(instance.getEffectiveMatchFormat(instance.jornadas[0], { ronda: 'Cuartos' }), 'UNO');
  assert.equal(instance.getEffectiveMatchFormat(instance.jornadas[0], { ronda: 'Semifinal' }), 'TRES');
  assert.throws(
    () => instance.getEffectiveMatchFormat({ ...instance.jornadas[0], desde: 'Ronda desconocida' }, { ronda: 'Final' }),
    /ronda válida/
  );
});

test('permite cambiar individualmente una eliminatoria mixta a un set y persiste el formato seleccionado', async () => {
  const instance = createEngine({ formato: 'MIXTO', desde: 'Semifinal', sistema: 'ELIM' });
  const match = {
    id: 'final-1', jornada: 'J1', categoria: 'IM-A', ronda: 'Final',
    orden: 1, estado: 'Pendiente', ganador: '', idsA: ['1'], idsB: ['2'], sets: []
  };
  let savedMatch;
  instance.partidos = [match];
  instance.callRemote = async (action, payload) => {
    assert.equal(action, 'guardarResultado');
    savedMatch = payload.partido;
    return { success: true };
  };

  await instance.guardarResultado(match.id, [[15, 12]], 'UNO');

  assert.equal(match.estado, 'Jugado');
  assert.equal(match.ganador, 'A');
  assert.equal(match.formato, 'UNO');
  assert.equal(savedMatch.formato, 'UNO');
  assert.throws(() => instance.validateScore({ ...match, formato: '' }, [[15, 12]]), /al menos dos sets/);
});

test('al cambiar de un set a mixto conserva el primer set y reabre los partidos que pasan a mejor de tres', async () => {
  const instance = createEngine({ formato: 'UNO', sistema: 'GRUPOS' });
  instance.remoteRevision = 'revision-base';
  instance.partidos = [
    {
      id: 'group-1', jornada: 'J1', categoria: 'IM-A', ronda: 'Fase de grupos',
      grupo: 'A', orden: 1, estado: 'Jugado', ganador: 'A',
      idsA: ['1'], idsB: ['2'], sets: [[15, 10]]
    },
    {
      id: 'quarter-1', jornada: 'J1', categoria: 'IM-A', ronda: 'Cuartos',
      orden: 1, estado: 'Jugado', ganador: 'A',
      idsA: ['1'], idsB: ['2'], sets: [[15, 10]]
    },
    {
      id: 'semi-1', jornada: 'J1', categoria: 'IM-A', ronda: 'Semifinal',
      orden: 1, estado: 'Pendiente', ganador: '',
      idsA: ['1'], idsB: ['3'], sets: []
    }
  ];

  await instance.actualizarFormatoJornada('J1', 'MIXTO', 'Cuartos');

  const groupMatch = instance.partidos.find(match => match.id === 'group-1');
  const quarter = instance.partidos.find(match => match.id === 'quarter-1');
  assert.equal(instance.jornadas[0].formato, 'MIXTO');
  assert.equal(instance.jornadas[0].desde, 'Cuartos');
  assert.equal(groupMatch.estado, 'Jugado');
  assert.deepEqual(groupMatch.sets, [[15, 10]]);
  assert.equal(quarter.estado, 'Pendiente');
  assert.equal(quarter.ganador, '');
  assert.deepEqual(quarter.sets, [[15, 10]]);
  assert.equal(instance.partidos.some(match => match.id === 'semi-1'), false);
  assert.equal(instance.lastSyncedSnapshot.jornadas[0].formato, 'MIXTO');
});

test('al reducir una eliminatoria a un set conserva el primer marcador y recalcula el ganador', async () => {
  const instance = createEngine({ formato: 'TRES', sistema: 'ELIM' });
  instance.remoteRevision = 'revision-base';
  const quarterfinals = Array.from({ length: 4 }, (_, index) => ({
    id: `qf-${index + 1}`,
    jornada: 'J1',
    categoria: 'IM-A',
    ronda: 'Cuartos',
    orden: index + 1,
    estado: 'Jugado',
    ganador: 'A',
    idsA: [String(index * 2 + 1)],
    idsB: [String(index * 2 + 2)],
    sets: index === 0 ? [[10, 15], [15, 10], [15, 12]] : [[15, 10], [15, 12]]
  }));
  instance.partidos = [
    ...quarterfinals,
    { id: 'semi-1', jornada: 'J1', categoria: 'IM-A', ronda: 'Semifinal', orden: 1, estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['5'], sets: [[15, 10], [15, 12]] },
    { id: 'semi-2', jornada: 'J1', categoria: 'IM-A', ronda: 'Semifinal', orden: 2, estado: 'Jugado', ganador: 'A', idsA: ['9'], idsB: ['13'], sets: [[15, 10], [15, 12]] },
    { id: 'final-1', jornada: 'J1', categoria: 'IM-A', ronda: 'Final', orden: 1, estado: 'Pendiente', ganador: '', idsA: ['1'], idsB: ['9'], sets: [] }
  ];

  await instance.actualizarFormatoJornada('J1', 'UNO');

  const firstQuarterfinal = instance.partidos.find(match => match.id === 'qf-1');
  assert.deepEqual(firstQuarterfinal.sets, [[10, 15]]);
  assert.equal(firstQuarterfinal.ganador, 'B');
  assert.equal(firstQuarterfinal.estado, 'Jugado');
  assert.equal(instance.partidos.filter(match => match.ronda === 'Semifinal').length, 2);
  assert.equal(instance.partidos.some(match => match.ronda === 'Final'), false);
});

test('muestra el título de eliminatoria según el número de partidos de la ronda', () => {
  assert.equal(getKnockoutRoundTitle(1), 'Final');
  assert.equal(getKnockoutRoundTitle(2), 'Semifinal');
  assert.equal(getKnockoutRoundTitle(4), 'Cuartos de final');
  assert.equal(getKnockoutRoundTitle(8), 'Octavos de final');
  assert.equal(getKnockoutRoundTitle(16), 'Dieciseisavos de final');
  assert.equal(getKnockoutRoundTitle(3), '');
});

test('actualiza una pareja inscrita en todos sus partidos y conserva los resultados', async () => {
  const instance = createEngine({ sistema: 'GRUPOS' });
  const participant = { id: '1+2', ids: ['1', '2'], nombres: ['Jugador Uno', 'Jugador Dos'] };
  const groupMatch = {
    id: 'group-1',
    jornada: 'J1',
    categoria: 'DM',
    ronda: 'Fase de grupos',
    idsA: ['1', '2'],
    nomA: ['Jugador Uno', 'Jugador Dos'],
    idsB: ['3', '4'],
    nomB: ['Jugador Tres', 'Jugador Cuatro'],
    sets: [[21, 18], [19, 21], [21, 17]],
    estado: 'Jugado',
    ganador: 'A',
    registrado: '2026-10-18T12:00:00.000Z'
  };
  const knockoutMatch = {
    ...groupMatch,
    id: 'knockout-1',
    ronda: 'Semifinal',
    idsA: ['5', '6'],
    nomA: ['Jugador Cinco', 'Jugador Seis'],
    idsB: ['2', '1'],
    nomB: ['Jugador Dos', 'Jugador Uno']
  };
  instance.inscritos['J1_DM'] = [
    participant,
    { id: '3+4', ids: ['3', '4'], nombres: ['Jugador Tres', 'Jugador Cuatro'] },
    { id: '5+6', ids: ['5', '6'], nombres: ['Jugador Cinco', 'Jugador Seis'] }
  ];
  instance.socios = [
    { id: '1', nombre: 'Jugador', apellidos: 'Uno' },
    { id: '2', nombre: 'Jugador', apellidos: 'Dos' },
    { id: '7', nombre: 'Jugador', apellidos: 'Siete' },
    { id: '8', nombre: 'Jugador', apellidos: 'Ocho' }
  ];
  instance.partidos = [groupMatch, knockoutMatch];
  let persistedSnapshot;
  instance.persistFullStateOrLocal = async snapshot => { persistedSnapshot = snapshot; };

  const changed = await instance.actualizarParejaInscrita('J1', 'DM', '1+2', ['7', '8']);

  assert.equal(changed, true);
  assert.deepEqual(instance.inscritos['J1_DM'][0], {
    id: '1+2',
    ids: ['7', '8'],
    nombres: ['Jugador Siete', 'Jugador Ocho']
  });
  assert.deepEqual(instance.partidos.map(match => [match.idsA, match.idsB]), [
    [['7', '8'], ['3', '4']],
    [['5', '6'], ['7', '8']]
  ]);
  assert.deepEqual(instance.partidos.map(match => [match.nomA, match.nomB]), [
    [['Jugador Siete', 'Jugador Ocho'], ['Jugador Tres', 'Jugador Cuatro']],
    [['Jugador Cinco', 'Jugador Seis'], ['Jugador Siete', 'Jugador Ocho']]
  ]);
  assert.deepEqual(instance.partidos[0].sets, groupMatch.sets);
  assert.equal(instance.partidos[0].estado, 'Jugado');
  assert.equal(instance.partidos[0].ganador, 'A');
  assert.equal(instance.partidos[0].registrado, groupMatch.registrado);
  assert.deepEqual(persistedSnapshot.partidos, instance.partidos);
});

test('impide asignar a una pareja un jugador ya inscrito en otra pareja', async () => {
  const instance = createEngine();
  instance.inscritos['J1_DM'] = [
    { id: '1+2', ids: ['1', '2'], nombres: ['Uno', 'Dos'] },
    { id: '3+4', ids: ['3', '4'], nombres: ['Tres', 'Cuatro'] }
  ];

  await assert.rejects(
    instance.actualizarParejaInscrita('J1', 'DM', '1+2', ['1', '3']),
    /más de una pareja/
  );
  assert.deepEqual(instance.inscritos['J1_DM'][0].ids, ['1', '2']);
});

test('edita los dos lados como parejas en partidos rotativos', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.competiciones['J1_DM'] = { sistema: 'ROTATIVOS' };
  instance.inscritos['J1_DM'] = ['1', '2', '3', '4', '5', '6'].map(id => ({
    id,
    ids: [id],
    nombres: [`Jugador ${id}`]
  }));
  instance.socios = ['1', '2', '3', '4', '5', '6'].map(id => ({
    id,
    nombre: 'Jugador',
    apellidos: id,
    sexo: 'M'
  }));
  instance.partidos = [{
    id: 'rotating-match',
    jornada: 'J1',
    categoria: 'DM',
    ronda: 'Fase de grupos',
    idsA: ['1', '2'],
    nomA: ['Jugador 1', 'Jugador 2'],
    idsB: ['3', '4'],
    nomB: ['Jugador 3', 'Jugador 4'],
    sets: [[21, 18]],
    estado: 'Jugado',
    ganador: 'A',
    registrado: '2026-10-18T12:00:00.000Z'
  }];
  let persistedMatches;
  instance.persistBracketMatches = async (changedMatches, updatedMatches) => {
    persistedMatches = { changedMatches, updatedMatches };
  };

  await instance.actualizarParticipantesPartido('rotating-match', ['2', '5'], ['3', '6']);

  const updatedMatch = instance.partidos[0];
  assert.deepEqual(updatedMatch.idsA, ['2', '5']);
  assert.deepEqual(updatedMatch.nomA, ['Jugador 2', 'Jugador 5']);
  assert.deepEqual(updatedMatch.idsB, ['3', '6']);
  assert.deepEqual(updatedMatch.nomB, ['Jugador 3', 'Jugador 6']);
  assert.deepEqual(updatedMatch.sets, []);
  assert.equal(updatedMatch.estado, 'Pendiente');
  assert.equal(updatedMatch.ganador, '');
  assert.deepEqual(persistedMatches.changedMatches, [updatedMatch]);

  await assert.rejects(
    instance.actualizarParticipantesPartido('rotating-match', ['1', '2'], ['2', '3']),
    /no puede aparecer en las dos parejas/
  );
});

test('permite cualquier combinación de jugadores en parejas rotativas mixtas', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.competiciones['J1_DX'] = { sistema: 'ROTATIVOS' };
  instance.inscritos['J1_DX'] = ['1', '2', '3', '4'].map(id => ({
    id,
    ids: [id],
    nombres: [`Jugador ${id}`]
  }));
  instance.socios = [
    { id: '1', nombre: 'Pedro', apellidos: 'Uno', sexo: 'M' },
    { id: '2', nombre: 'Iván', apellidos: 'Dos', sexo: 'M' },
    { id: '3', nombre: 'Elisa', apellidos: 'Tres', sexo: 'F' },
    { id: '4', nombre: 'Juan', apellidos: 'Cuatro', sexo: 'M' }
  ];
  instance.partidos = [{
    id: 'rotating-mixed-match',
    jornada: 'J1',
    categoria: 'DX',
    ronda: 'Fase de grupos',
    idsA: ['1', '2'],
    nomA: ['Pedro Uno', 'Iván Dos'],
    idsB: ['3', '4'],
    nomB: ['Elisa Tres', 'Juan Cuatro'],
    sets: [],
    estado: 'Pendiente',
    ganador: ''
  }];
  instance.persistBracketMatches = async () => {};

  await instance.actualizarParticipantesPartido(
    'rotating-mixed-match',
    ['1', '2'],
    ['3', '4']
  );

  assert.deepEqual(instance.partidos[0].idsA, ['1', '2']);
  assert.deepEqual(instance.partidos[0].idsB, ['3', '4']);
});

test('conserva cambios locales cuando la hoja remota cambió desde la última carga', async () => {
  const instance = createEngine();
  instance.remoteRevision = 'revision-base';
  instance.localChangesPending = true;
  instance.jornadas[0].fecha = '2026-12-01';
  instance.callRemote = async () => ({
    revision: 'revision-remota-nueva',
    socios: [],
    jornadas: [{ id: 'J1', fecha: '2026-10-18' }],
    inscritos: {},
    competiciones: {},
    partidos: []
  });

  await instance.fetchAllFromSheets();

  assert.equal(instance.jornadas[0].fecha, '2026-12-01');
  assert.equal(instance.remoteRevision, 'revision-base');
  assert.equal(instance.remoteConflictRevision, 'revision-remota-nueva');
  assert.equal(instance.localChangesPending, true);
});

test('preserva la marca local de parejas rotativas si Apps Script devuelve una jornada sin ella', async () => {
  const instance = createEngine();
  instance.jornadas[0].parejasRotativas = true;
  instance.callRemote = async () => ({
    revision: 'revision-remota',
    socios: [],
    jornadas: [{ id: 'J1', fecha: '2026-10-18', parejasRotativas: false }],
    inscritos: {},
    competiciones: {},
    partidos: []
  });

  await instance.fetchAllFromSheets({ discardLocal: true });

  assert.equal(instance.jornadas[0].parejasRotativas, true);
  assert.equal(instance.localChangesPending, true);
  assert.equal(instance.remoteRevision, 'revision-remota');
  assert.match(instance.lastRemoteError, /Apps Script actualizado/);
});

test('restaura una copia completa, incluidos socios, y verifica el contenido remoto', async () => {
  const instance = createEngine();
  instance.saveState = () => {};
  instance.syncAllToSheets = BadmintonEngine.prototype.syncAllToSheets.bind(instance);
  const backup = {
    socios: [{ id: 's1', nombre: 'Ana', apellidos: 'Prueba', categoria: 'B', sexo: 'F' }],
    jornadas: [],
    inscritos: {},
    competiciones: {},
    partidos: []
  };
  let remoteRead = 0;
  const actions = [];
  instance.callRemote = async (action, payload = {}) => {
    actions.push(action);
    if (action === 'getAllData') {
      remoteRead++;
      return {
        ...backup,
        socios: remoteRead === 1 ? [] : backup.socios,
        revision: remoteRead === 1 ? 'revision-actual' : 'revision-restaurada'
      };
    }
    if (action === 'syncAll') {
      assert.deepEqual(payload.data.socios, backup.socios);
      return { revision: 'revision-sync', jornadas: 0, partidos: 0 };
    }
    throw new Error(`Acción inesperada: ${action}`);
  };

  const result = await instance.restoreBackupToSheets(backup);

  assert.deepEqual(actions, ['getAllData', 'syncAll', 'getAllData']);
  assert.equal(result.revision, 'revision-sync');
  assert.deepEqual(instance.socios, backup.socios);
  assert.equal(instance.remoteRevision, 'revision-restaurada');
  assert.equal(instance.localChangesPending, false);
  assert.equal(instance.lastSyncStatus, 'synced');
});

test('rechaza copias incompletas antes de consultar o cambiar Google Sheets', async () => {
  const instance = createEngine();
  let remoteCalls = 0;
  instance.callRemote = async () => {
    remoteCalls++;
    throw new Error('No debería consultar Sheets.');
  };

  await assert.rejects(
    instance.restoreBackupToSheets({ jornadas: [], partidos: [] }),
    /copia completa/
  );
  assert.equal(remoteCalls, 0);
});

test('rechaza una sincronización que confirma el guardado pero pierde la marca rotativa', async () => {
  const instance = createEngine();
  instance.jornadas[0].parejasRotativas = true;
  instance.remoteRevision = 'revision-base';
  instance.syncAllToSheets = BadmintonEngine.prototype.syncAllToSheets.bind(instance);
  instance.callRemote = async action => action === 'syncAll'
    ? { revision: 'revision-guardada' }
    : {
        revision: 'revision-guardada',
        jornadas: [{ id: 'J1', parejasRotativas: false }]
      };

  await assert.rejects(
    instance.syncAllToSheets(),
    /no guardó la marca de parejas rotativas/
  );

  assert.equal(instance.localChangesPending, true);
  assert.equal(instance.lastSyncStatus, 'remote-error');
});

test('rechaza una sincronización que pierde los puntos precalculados de dobles mixtos', async () => {
  const instance = createEngine();
  instance.remoteRevision = 'revision-base';
  instance.competiciones['J1_DX'] = {
    sistema: 'GRUPOS',
    puntosPrecalculados: { m1: 125 }
  };
  instance.syncAllToSheets = BadmintonEngine.prototype.syncAllToSheets.bind(instance);
  instance.callRemote = async action => action === 'syncAll'
    ? { revision: 'revision-guardada' }
    : {
        revision: 'revision-guardada',
        jornadas: instance.jornadas,
        competiciones: { 'J1_DX': { sistema: 'GRUPOS', puntosPrecalculados: {} } }
      };

  await assert.rejects(instance.syncAllToSheets(), /no guardó los puntos precalculados/);

  assert.equal(instance.localChangesPending, true);
  assert.equal(instance.lastSyncStatus, 'remote-error');
});

test('requiere confirmación antes de reemplazar una versión remota divergente', async () => {
  const instance = new BadmintonEngine();
  instance.saveState = () => {};
  instance.remoteRevision = 'revision-base';
  instance.remoteConflictRevision = 'revision-remota-nueva';
  instance.jornadas = [{ id: 'J1' }];
  instance.partidos = [];
  let revisionUsed;
  instance.callRemote = async () => {
    revisionUsed = instance.remoteRevision;
    instance.remoteRevision = 'revision-confirmada';
    return { jornadas: 1, partidos: 0, revision: instance.remoteRevision };
  };

  await assert.rejects(
    instance.syncAllToSheets(),
    /Confirma explícitamente/
  );
  await instance.syncAllToSheets(undefined, { confirmedOverwrite: true });

  assert.equal(revisionUsed, 'revision-remota-nueva');
  assert.equal(instance.remoteConflictRevision, null);
  assert.equal(instance.localChangesPending, false);
});

test('cambia el destino remoto sin reutilizar una revisión de la hoja anterior', () => {
  const instance = new BadmintonEngine();
  instance.saveState = () => {};
  instance.remoteRevision = 'revision-antigua';
  instance.remoteConflictRevision = 'conflicto-antiguo';

  instance.setWebAppUrl('https://example.test/apps-script');

  assert.equal(instance.remoteRevision, null);
  assert.equal(instance.remoteConflictRevision, null);
});

test('el backend valida resultados con los participantes y ronda guardados', () => {
  const context = {};
  runInNewContext(`${APPS_SCRIPT_CODE}\nthis.guardarResultado = guardarResultado;`, context);
  const row = ['M1', 'J1', '2026-10-18', 'IM-A', 'Fase de grupos', '', 1, 'Pendiente', '1', 'Jugador 1', '2', 'Jugador 2', '[]', ''];
  const sheet = {
    getDataRange: () => ({ getValues: () => [[], row] }),
    getRange: (_rowNumber, columnNumber) => ({
      setValue: value => { row[columnNumber - 1] = value; }
    })
  };
  context.getOrCreateSheet = () => sheet;
  context.getJornadas = () => [{
    id: 'J1',
    formato: 'MIXTO',
    desde: 'Semifinal',
    puntosSet: 15,
    ganarPor2: false
  }];

  assert.throws(
    () => context.guardarResultado('M1', [[15, 0], [15, 0]], 'A', {
      id: 'M1',
      jornada: 'J1',
      ronda: 'Semifinal',
      idsA: ['otro-jugador'],
      idsB: ['otro-rival']
    }),
    /un solo set/
  );
  assert.equal(row[7], 'Pendiente');
});

test('el backend acepta y guarda el formato individual de un partido', () => {
  const context = {};
  runInNewContext(`${APPS_SCRIPT_CODE}\nthis.guardarResultado = guardarResultado;`, context);
  const row = ['M1', 'J1', '2026-10-18', 'IM-A', 'Final', '', 1, 'Pendiente', '1', 'Jugador 1', '2', 'Jugador 2', '[]', ''];
  const sheet = {
    getDataRange: () => ({ getValues: () => [[], row] }),
    getRange: (_rowNumber, columnNumber) => ({
      setValue: value => { row[columnNumber - 1] = value; }
    })
  };
  context.getOrCreateSheet = () => sheet;
  context.getJornadas = () => [{
    id: 'J1',
    formato: 'MIXTO',
    desde: 'Semifinal',
    puntosSet: 15,
    ganarPor2: false
  }];

  assert.equal(context.guardarResultado('M1', [[15, 12]], 'A', {
    id: 'M1',
    jornada: 'J1',
    ronda: 'Final',
    idsA: ['1'],
    idsB: ['2'],
    formato: 'UNO'
  }), true);
  assert.equal(row[7], 'Jugado');
  assert.equal(row[12], '[[15,12]]');
  assert.equal(row[13], 'A');
  assert.equal(row[14], 'UNO');
});

test('añade la columna de formato individual a la hoja de partidos existente', () => {
  const headers = [
    'ID', 'JornadaID', 'Fecha', 'Categoria', 'Ronda', 'Grupo', 'Orden',
    'Estado', 'IdsA', 'NomA', 'IdsB', 'NomB', 'Sets', 'Ganador'
  ];
  const sheet = {
    getLastColumn: () => headers.length,
    getRange: (_rowNumber, columnNumber) => ({
      getValue: () => headers[columnNumber - 1],
      setValue: value => { headers[columnNumber - 1] = value; return sheet.getRange(1, columnNumber); },
      setFontWeight: () => {}
    })
  };
  const context = {};
  runInNewContext(`${APPS_SCRIPT_CODE}\nthis.getPartidosSheet = getPartidosSheet;`, context);
  context.getOrCreateSheet = () => sheet;

  context.getPartidosSheet();

  assert.equal(headers[14], 'FormatoPartido');
  assert.equal(headers[15], 'PuntosPartido');
  assert.equal(headers.length, 16);
});

test('añade columnas de rondas rotativas a Competiciones sin alterar las existentes', () => {
  const headers = ['JornadaID', 'Categoria', 'Sistema', 'Grupos', 'Clasifican'];
  const sheet = {
    getLastColumn: () => headers.length,
    getRange: (_rowNumber, columnNumber) => ({
      getValue: () => headers[columnNumber - 1],
      setValue: value => { headers[columnNumber - 1] = value; return sheet.getRange(1, columnNumber); },
      setFontWeight: () => {}
    })
  };
  const context = {};
  runInNewContext(`${APPS_SCRIPT_CODE}\nthis.getCompeticionesSheet = getCompeticionesSheet;`, context);
  context.getOrCreateSheet = () => sheet;

  context.getCompeticionesSheet();

  assert.deepEqual(headers, [
    'JornadaID', 'Categoria', 'Sistema', 'Grupos', 'Clasifican',
    'PuntosPrecalculados', 'Rondas', 'PartidosPorRonda'
  ]);
});

test('lee puntos precalculados y configuración rotativa desde la hoja Competiciones', () => {
  const competitionSheet = {
    getDataRange: () => ({
      getValues: () => [
        ['JornadaID', 'Categoria', 'Sistema', 'Grupos', 'Clasifican', 'PuntosPrecalculados', 'Rondas', 'PartidosPorRonda'],
        ['J1', 'DX', 'ROTATIVOS', 1, 0, '{"m1":125,"f1":110}', 3, 2]
      ]
    })
  };
  const emptySheet = { getDataRange: () => ({ getValues: () => [[]] }) };
  const context = {};
  runInNewContext(`${APPS_SCRIPT_CODE}\nthis.getAllData = getAllData;`, context);
  context.getCompeticionesSheet = () => competitionSheet;
  context.getPartidosSheet = () => emptySheet;
  context.getOrCreateSheet = () => emptySheet;
  context.getSocios = () => [];
  context.getJornadas = () => [];
  context.getSheetsRevision = () => 'revision-test';

  const data = context.getAllData();

  assert.equal(data.competiciones['J1_DX'].puntosPrecalculados.m1, 125);
  assert.equal(data.competiciones['J1_DX'].puntosPrecalculados.f1, 110);
  assert.equal(data.competiciones['J1_DX'].rondas, 3);
  assert.equal(data.competiciones['J1_DX'].partidosPorRonda, 2);
});

test('sincroniza los socios de una copia en las columnas actuales de la hoja Socios', () => {
  const context = {};
  runInNewContext(`${APPS_SCRIPT_CODE}\nthis.syncAll = syncAll;`, context);
  let revisionCalls = 0;
  const writes = [];
  const sheet = name => ({
    name,
    getLastRow: () => 1,
    getRange: () => ({ getValues: () => [] })
  });
  context.getSheetsRevision = () => revisionCalls++ === 0 ? 'revision-previa' : 'revision-nueva';
  context.getJornadasSheet = () => sheet('Jornadas');
  context.getJornadasColumns = () => ({
    id: 0, fecha: 1, modalidad: 2, formato: 3, desde: 4,
    puntosSet: 5, ganarPor2: 6, estado: 7, rotating: 8, width: 9
  });
  context.sheetRows = () => [];
  context.jornadaRow = () => [];
  context.getOrCreateSheet = name => sheet(name);
  context.getCompeticionesSheet = () => sheet('Competiciones');
  context.getPartidosSheet = () => sheet('Partidos');
  context._partidoRow = () => [];
  context.replaceSheetRows = (targetSheet, width, rows) => {
    writes.push({ name: targetSheet.name, width, rows });
  };

  context.syncAll({
    socios: [{ id: 's1', nombre: 'Ana', apellidos: 'Prueba', categoria: 'B', sexo: 'F' }],
    jornadas: [],
    inscritos: {},
    competiciones: {},
    partidos: []
  }, 'revision-previa');

  const sociosWrite = writes.find(write => write.name === 'Socios');
  assert.equal(sociosWrite.width, 5);
  assert.equal(
    JSON.stringify(sociosWrite.rows),
    JSON.stringify([['s1', 'Ana', 'Prueba', 'B', 'F']])
  );
});

test('reconoce los encabezados de Jornadas existentes y añade parejas rotativas sin sobrescribir columnas', () => {
  const headers = [
    'ID_Jornada', 'Fecha', 'Modalidad', 'Formato', 'BO3_Desde',
    'PuntosSet', 'GanarPor2', 'Creada', 'Estado'
  ];
  const rows = [[
    'J20261002', '2026-10-02', 'Dobles', 'MIXTO', 'Fase eliminatoria',
    15, false, 'En Curso', ''
  ]];
  const sheet = {
    getLastColumn: () => headers.length,
    getDataRange: () => ({
      getValues: () => [
        [...headers],
        ...rows.map(row => [...row, ...Array(Math.max(0, headers.length - row.length)).fill('')])
      ]
    }),
    getRange: (rowNumber, columnNumber, rowCount, columnCount) => {
      if (rowCount !== undefined && columnCount !== undefined) {
        return {
          getValues: () => [headers.slice(columnNumber - 1, columnNumber - 1 + columnCount)]
        };
      }
      const range = {
        getValue: () => rowNumber === 1
          ? headers[columnNumber - 1]
          : rows[rowNumber - 2]?.[columnNumber - 1],
        setValue: value => {
          if (rowNumber === 1) {
            headers[columnNumber - 1] = value;
          } else {
            rows[rowNumber - 2][columnNumber - 1] = value;
          }
          return range;
        },
        setFontWeight: () => {}
      };
      return range;
    },
    appendRow: row => rows.push([...row])
  };
  const context = {
    SpreadsheetApp: {
      openById: () => ({ getSheetByName: () => sheet })
    },
    Utilities: {
      formatDate: value => String(value)
    },
    Session: {
      getScriptTimeZone: () => 'UTC'
    }
  };
  runInNewContext(
    `${APPS_SCRIPT_CODE}\nthis.getJornadas = getJornadas; this.getJornadasSheet = getJornadasSheet; this.getJornadasColumns = getJornadasColumns; this.jornadaRow = jornadaRow; this.crearJornada = crearJornada;`,
    context
  );

  const jornadas = context.getJornadas();
  assert.equal(headers[9], 'ParejasRotativas');
  assert.equal(jornadas[0].id, 'J20261002');
  assert.equal(jornadas[0].desde, 'Fase eliminatoria');
  assert.equal(jornadas[0].definitiva, false);
  assert.equal(jornadas[0].parejasRotativas, false);
  assert.equal(rows[0][7], 'En Curso');
  assert.equal(rows[0][8], 'En Curso');

  const columns = context.getJornadasColumns(context.getJornadasSheet());
  const updatedRow = context.jornadaRow({
    id: 'J20261002',
    fecha: '2026-10-02',
    modalidad: 'Dobles',
    formato: 'MIXTO',
    desde: 'Fase eliminatoria',
    puntosSet: 15,
    ganarPor2: false,
    definitiva: false,
    parejasRotativas: true
  }, columns, rows[0]);

  assert.equal(updatedRow[7], 'En Curso');
  assert.equal(updatedRow[8], 'En Curso');
  assert.equal(updatedRow[9], true);

  context.crearJornada({
    id: 'J20261016',
    fecha: '2026-10-16',
    modalidad: 'Dobles mixtos',
    formato: 'UNO',
    parejasRotativas: true,
    puntosSet: 15,
    ganarPor2: false
  });
  assert.equal(rows[1][9], true);
  assert.equal(context.getJornadas()[1].parejasRotativas, true);
});

test('borrar un resultado eliminatorio invalida también las rondas posteriores', async () => {
  const instance = createEngine({ sistema: 'ELIM' });
  instance.remoteRevision = 'revision-base';
  const semifinal = {
    id: 'semi-1',
    jornada: 'J1',
    categoria: 'IM-A',
    ronda: 'Semifinal',
    orden: 1,
    estado: 'Jugado',
    ganador: 'A',
    idsA: ['1'],
    idsB: ['2'],
    sets: [[15, 10]],
    registrado: 1
  };
  const final = {
    id: 'final-1',
    jornada: 'J1',
    categoria: 'IM-A',
    ronda: 'Final',
    orden: 1,
    estado: 'Pendiente',
    ganador: '',
    idsA: ['1'],
    idsB: ['3'],
    sets: []
  };
  instance.partidos = [semifinal, final];

  await instance.borrarResultado(semifinal.id);

  assert.equal(instance.partidos.find(match => match.id === semifinal.id).estado, 'Pendiente');
  assert.equal(instance.partidos.some(match => match.ronda === 'Final'), false);
  assert.equal(instance.lastSyncedSnapshot.partidos.some(match => match.ronda === 'Final'), false);
});

test('corregir un ganador anterior reinicia las rondas que dependían de él', async () => {
  const instance = createEngine({ formato: 'UNO', sistema: 'ELIM' });
  instance.remoteRevision = 'revision-base';
  instance.callRemote = async () => {
    instance.remoteRevision = 'revision-result';
    return true;
  };
  instance.jornadas[0].formato = 'UNO';
  const quarterfinals = Array.from({ length: 4 }, (_, index) => ({
    id: `qf-${index + 1}`,
    jornada: 'J1',
    categoria: 'IM-A',
    ronda: 'Cuartos',
    orden: index + 1,
    estado: 'Jugado',
    ganador: 'A',
    idsA: [String(index * 2 + 1)],
    idsB: [String(index * 2 + 2)],
    nomA: [`Jugador ${index * 2 + 1}`],
    nomB: [`Jugador ${index * 2 + 2}`],
    sets: [[15, 10]]
  }));
  const semifinals = [
    { id: 'sf-1', jornada: 'J1', categoria: 'IM-A', ronda: 'Semifinal', orden: 1, estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['3'], nomA: ['Jugador 1'], nomB: ['Jugador 3'], sets: [[15, 10]] },
    { id: 'sf-2', jornada: 'J1', categoria: 'IM-A', ronda: 'Semifinal', orden: 2, estado: 'Jugado', ganador: 'A', idsA: ['5'], idsB: ['7'], nomA: ['Jugador 5'], nomB: ['Jugador 7'], sets: [[15, 10]] }
  ];
  const final = {
    id: 'f-1',
    jornada: 'J1',
    categoria: 'IM-A',
    ronda: 'Final',
    orden: 1,
    estado: 'Jugado',
    ganador: 'A',
    idsA: ['1'],
    idsB: ['5'],
    nomA: ['Jugador 1'],
    nomB: ['Jugador 5'],
    sets: [[15, 10]]
  };
  instance.partidos = [...quarterfinals, ...semifinals, final];

  await instance.guardarResultado('qf-1', [[10, 15]]);

  const regeneratedSemifinals = instance.partidos.filter(match => match.ronda === 'Semifinal');
  assert.equal(regeneratedSemifinals.length, 2);
  assert.deepEqual(regeneratedSemifinals[0].idsA, ['2']);
  assert.equal(regeneratedSemifinals[0].estado, 'Pendiente');
  assert.equal(instance.partidos.some(match => match.ronda === 'Final'), false);
});

test('editar el resultado de grupos invalida el cuadro calculado con la clasificación anterior', async () => {
  const instance = createEngine({ formato: 'UNO', sistema: 'GRUPOS' });
  instance.remoteRevision = 'revision-base';
  instance.callRemote = async () => {
    instance.remoteRevision = 'revision-result';
    return true;
  };
  instance.partidos = [
    { id: 'group-match', jornada: 'J1', categoria: 'IM-A', ronda: 'Fase de grupos', grupo: 'A', orden: 1, estado: 'Jugado', ganador: 'A', idsA: ['1'], idsB: ['2'], nomA: ['Jugador 1'], nomB: ['Jugador 2'], sets: [[15, 10]] },
    { id: 'knockout-match', jornada: 'J1', categoria: 'IM-A', ronda: 'Semifinal', orden: 1, estado: 'Pendiente', ganador: '', idsA: ['1'], idsB: ['3'], nomA: ['Jugador 1'], nomB: ['Jugador 3'], sets: [] }
  ];

  await instance.guardarResultado('group-match', [[10, 15]]);

  assert.equal(instance.partidos.find(match => match.id === 'group-match').ganador, 'B');
  assert.equal(instance.partidos.some(match => match.ronda === 'Semifinal'), false);
});

test('genera seis rondas rotativas equilibrando las participaciones en dobles masculinos', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.jornadas[0].modalidad = 'Dobles';
  instance.socios = Array.from({ length: 8 }, (_, index) => ({
    id: String(index + 1),
    nombre: `Jugador ${index + 1}`,
    apellidos: 'Prueba',
    sexo: 'M'
  }));

  for (let id = 1; id <= 8; id++) {
    await instance.anadirInscrito('J1', 'DM', [String(id)]);
  }
  await instance.crearCompeticion('J1', 'DM', { sistema: 'ROTATIVOS' });

  const matches = instance.partidos.filter(match => match.categoria === 'DM');
  assert.equal(matches.length, 12);
  assert.deepEqual(
    [...new Set(matches.map(match => match.grupo))],
    ['Ronda 1', 'Ronda 2', 'Ronda 3', 'Ronda 4', 'Ronda 5', 'Ronda 6']
  );
  const appearances = new Map();
  matches.forEach(match => {
    assert.equal(match.idsA.length, 2);
    assert.equal(match.idsB.length, 2);
    assert.equal(new Set([...match.idsA, ...match.idsB]).size, 4);
    [...match.idsA, ...match.idsB].forEach(id => appearances.set(id, (appearances.get(id) || 0) + 1));
  });
  assert.deepEqual([...appearances.values()], Array(8).fill(6));
});

test('genera únicamente las rondas y los partidos por ronda configurados', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.jornadas[0].modalidad = 'Dobles';
  instance.socios = Array.from({ length: 8 }, (_, index) => ({
    id: String(index + 1),
    nombre: `Jugador ${index + 1}`,
    apellidos: 'Prueba',
    sexo: 'M'
  }));
  for (let id = 1; id <= 8; id++) {
    await instance.anadirInscrito('J1', 'DM', [String(id)]);
  }

  await instance.crearCompeticion('J1', 'DM', {
    sistema: 'ROTATIVOS',
    rondas: 3,
    partidosPorRonda: 1
  });

  assert.equal(instance.partidos.length, 3);
  assert.deepEqual([...new Set(instance.partidos.map(match => match.grupo))], [
    'Ronda 1', 'Ronda 2', 'Ronda 3'
  ]);
  assert.deepEqual(instance.competiciones['J1_DM'], {
    sistema: 'ROTATIVOS',
    grupos: 1,
    clasifican: 0,
    rondas: 3,
    partidosPorRonda: 1
  });
});

test('actualiza la configuración rotativa y reemplaza la fase anterior y su final', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.jornadas[0].modalidad = 'Dobles';
  instance.socios = Array.from({ length: 8 }, (_, index) => ({
    id: String(index + 1),
    nombre: `Jugador ${index + 1}`,
    apellidos: 'Prueba',
    sexo: 'M'
  }));
  for (let id = 1; id <= 8; id++) {
    await instance.anadirInscrito('J1', 'DM', [String(id)]);
  }
  await instance.crearCompeticion('J1', 'DM', {
    sistema: 'ROTATIVOS',
    rondas: 2,
    partidosPorRonda: 1
  });
  instance.partidos[0].estado = 'Jugado';
  instance.partidos[0].sets = [[15, 10]];
  instance.partidos.push({
    id: 'final',
    jornada: 'J1',
    categoria: 'DM',
    ronda: 'Final',
    estado: 'Jugado',
    sets: [[15, 10]]
  });
  const calls = [];
  instance.callRemote = async (action, payload) => {
    calls.push({ action, payload });
    return true;
  };

  await instance.actualizarCompeticionRotativos('J1', 'DM', {
    rondas: 3,
    partidosPorRonda: 2
  });

  assert.equal(instance.partidos.length, 6);
  assert.ok(instance.partidos.every(match => match.estado === 'Pendiente'));
  assert.equal(instance.competiciones['J1_DM'].rondas, 3);
  assert.equal(instance.competiciones['J1_DM'].partidosPorRonda, 2);
  assert.equal(calls[0].action, 'actualizarCompeticionRotativos');
  assert.equal(calls[0].payload.partidos.length, 6);
});

test('verifica en Google Sheets la configuración rotativa y el calendario regenerado', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.inscritos['J1_DM'] = Array.from({ length: 4 }, (_, index) => ({
    id: String(index + 1),
    ids: [String(index + 1)],
    nombres: [`Jugador ${index + 1}`]
  }));
  instance.socios = instance.inscritos['J1_DM'].map((participant, index) => ({
    id: participant.id,
    nombre: `Jugador ${index + 1}`,
    apellidos: 'Prueba',
    sexo: 'M'
  }));
  instance.competiciones['J1_DM'] = { sistema: 'ROTATIVOS', grupos: 1, clasifican: 0 };
  let savedPayload;
  const actions = [];
  instance.callRemote = async (action, payload) => {
    actions.push(action);
    if (action === 'actualizarCompeticionRotativos') {
      savedPayload = payload;
      instance.lastSyncStatus = 'synced';
      return true;
    }
    if (action === 'getAllData') {
      return {
        competiciones: {
          'J1_DM': {
            rondas: savedPayload.cfg.rondas,
            partidosPorRonda: savedPayload.cfg.partidosPorRonda
          }
        },
        partidos: savedPayload.partidos
      };
    }
    throw new Error(`Acción inesperada: ${action}`);
  };

  await instance.actualizarCompeticionRotativos('J1', 'DM', {
    rondas: 2,
    partidosPorRonda: 1
  });

  assert.deepEqual(actions, ['actualizarCompeticionRotativos', 'getAllData']);
  assert.equal(instance.lastSyncStatus, 'synced');
  assert.equal(instance.localChangesPending, false);
});

test('persiste la opción de parejas rotativas en jornadas de dobles, no en individuales', async () => {
  const instance = createEngine();
  const rotating = await instance.crearJornada({
    fecha: '2026-11-20',
    modalidad: 'Dobles',
    formato: 'UNO',
    puntosSet: 15,
    parejasRotativas: true
  });
  const individual = await instance.crearJornada({
    fecha: '2026-11-27',
    modalidad: 'Individual',
    formato: 'UNO',
    puntosSet: 15,
    parejasRotativas: true
  });

  assert.equal(rotating.parejasRotativas, true);
  assert.equal(individual.parejasRotativas, false);
  assert.equal(instance.getStateSnapshot().jornadas.find(item => item.id === rotating.id).parejasRotativas, true);
});

test('genera rondas mixtas con una mujer y un hombre en cada lado e impide repetir inscripciones', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.jornadas[0].modalidad = 'Dobles mixtos';
  instance.socios = [
    ...Array.from({ length: 20 }, (_, index) => ({
      id: String(index + 1),
      nombre: `Hombre ${index + 1}`,
      apellidos: 'Prueba',
      sexo: 'M'
    })),
    ...Array.from({ length: 15 }, (_, index) => ({
      id: String(index + 21),
      nombre: `Mujer ${index + 1}`,
      apellidos: 'Prueba',
      sexo: 'F'
    }))
  ];

  for (let id = 1; id <= 35; id++) {
    await instance.anadirInscrito('J1', 'DX', [String(id)]);
  }
  await assert.rejects(instance.anadirInscrito('J1', 'DX', ['1']), /ya está inscrito/);
  instance.socios.push({ id: '36', nombre: 'Sin sexo', apellidos: 'Prueba', sexo: '' });
  await assert.rejects(instance.anadirInscrito('J1', 'DX', ['36']), /sexo indicado/);
  await instance.crearCompeticion('J1', 'DX', { sistema: 'ROTATIVOS' });

  assert.equal(instance.partidos.length, 42);
  assert.deepEqual(
    Array.from({ length: 6 }, (_, index) =>
      instance.partidos.filter(match => match.grupo === `Ronda ${index + 1}`).length
    ),
    Array(6).fill(7)
  );
  const appearances = new Map();
  for (let round = 1; round <= 6; round++) {
    const roundMatches = instance.partidos.filter(match => match.grupo === `Ronda ${round}`);
    const roundPlayerIds = roundMatches.flatMap(match => [...match.idsA, ...match.idsB]);
    assert.equal(new Set(roundPlayerIds).size, 28);
    roundPlayerIds.forEach(id => appearances.set(id, (appearances.get(id) || 0) + 1));
  }
  const maleAppearances = Array.from({ length: 20 }, (_, index) => appearances.get(String(index + 1)));
  const femaleAppearances = Array.from({ length: 15 }, (_, index) => appearances.get(String(index + 21)));
  assert.ok(Math.max(...maleAppearances) - Math.min(...maleAppearances) <= 1);
  assert.ok(Math.max(...femaleAppearances) - Math.min(...femaleAppearances) <= 1);
  assert.equal(maleAppearances.reduce((sum, count) => sum + count, 0), 84);
  assert.equal(femaleAppearances.reduce((sum, count) => sum + count, 0), 84);
  instance.partidos.forEach(match => {
    for (const side of ['A', 'B']) {
      const sexes = match[`ids${side}`].map(id =>
        instance.socios.find(socio => socio.id === id).sexo
      );
      assert.deepEqual(sexes.sort(), ['F', 'M']);
    }
  });
});

test('no limita el número de partidos por ronda y reparte descansos con inscritos no divisibles entre cuatro', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.jornadas[0].modalidad = 'Dobles';
  instance.socios = Array.from({ length: 26 }, (_, index) => ({
    id: String(index + 1),
    nombre: `Jugador ${index + 1}`,
    apellidos: 'Prueba',
    sexo: 'M'
  }));
  for (let id = 1; id <= 26; id++) {
    await instance.anadirInscrito('J1', 'DM', [String(id)]);
  }
  await instance.crearCompeticion('J1', 'DM', { sistema: 'ROTATIVOS' });

  assert.equal(instance.partidos.length, 36);
  const appearances = new Map();
  for (let round = 1; round <= 6; round++) {
    const roundMatches = instance.partidos.filter(match => match.grupo === `Ronda ${round}`);
    const roundPlayerIds = roundMatches.flatMap(match => [...match.idsA, ...match.idsB]);
    assert.equal(roundMatches.length, 6);
    assert.equal(new Set(roundPlayerIds).size, 24);
    roundPlayerIds.forEach(id => appearances.set(id, (appearances.get(id) || 0) + 1));
  }
  const counts = Array.from({ length: 26 }, (_, index) => appearances.get(String(index + 1)) || 0);
  assert.ok(Math.max(...counts) - Math.min(...counts) <= 1);
  assert.equal(counts.reduce((sum, count) => sum + count, 0), 144);
});

test('clasifica individualmente y genera la final mixta con los dos primeros de cada sexo', async () => {
  const instance = createEngine({ sistema: 'ROTATIVOS' });
  instance.jornadas[0].parejasRotativas = true;
  instance.jornadas[0].modalidad = 'Dobles mixtos';
  instance.socios = [
    { id: 'm1', nombre: 'Hombre 1', apellidos: 'Prueba', sexo: 'M' },
    { id: 'm2', nombre: 'Hombre 2', apellidos: 'Prueba', sexo: 'M' },
    { id: 'f1', nombre: 'Mujer 1', apellidos: 'Prueba', sexo: 'F' },
    { id: 'f2', nombre: 'Mujer 2', apellidos: 'Prueba', sexo: 'F' }
  ];
  const inscritos = instance.socios.map(player => ({
    id: player.id,
    ids: [player.id],
    nombres: [`${player.nombre} ${player.apellidos}`]
  }));
  instance.inscritos['J1_DX'] = inscritos;
  instance.competiciones['J1_DX'] = { sistema: 'ROTATIVOS', grupos: 1, clasifican: 0 };
  instance.partidos = [
    { id: 'r1', jornada: 'J1', categoria: 'DX', ronda: 'Fase de grupos', grupo: 'Ronda 1', estado: 'Jugado', ganador: 'A', idsA: ['f1', 'm1'], idsB: ['f2', 'm2'], sets: [[15, 10]] },
    { id: 'r2', jornada: 'J1', categoria: 'DX', ronda: 'Fase de grupos', grupo: 'Ronda 2', estado: 'Jugado', ganador: 'A', idsA: ['f1', 'm1'], idsB: ['f2', 'm2'], sets: [[15, 10]] },
    { id: 'r3', jornada: 'J1', categoria: 'DX', ronda: 'Fase de grupos', grupo: 'Ronda 3', estado: 'Jugado', ganador: 'A', idsA: ['f1', 'm1'], idsB: ['f2', 'm2'], sets: [[15, 10]] },
    { id: 'r4', jornada: 'J1', categoria: 'DX', ronda: 'Fase de grupos', grupo: 'Ronda 4', estado: 'Jugado', ganador: 'B', idsA: ['f2', 'm2'], idsB: ['f1', 'm1'], sets: [[10, 15]] },
    { id: 'r5', jornada: 'J1', categoria: 'DX', ronda: 'Fase de grupos', grupo: 'Ronda 5', estado: 'Jugado', ganador: 'B', idsA: ['f2', 'm2'], idsB: ['f1', 'm1'], sets: [[10, 15]] },
    { id: 'r6', jornada: 'J1', categoria: 'DX', ronda: 'Fase de grupos', grupo: 'Ronda 6', estado: 'Jugado', ganador: 'B', idsA: ['f2', 'm2'], idsB: ['f1', 'm1'], sets: [[10, 15]] }
  ];
  const detail = instance.getCompeticionDetalle('J1', 'DX');
  const ranking = detail.clasificacion['Clasificación individual'];
  assert.equal(ranking.find(player => player.id === 'm1').G, 6);
  assert.equal(ranking.find(player => player.id === 'f1').PF, 90);
  instance.persistBracketMatches = async (matches, updatedMatches) => {
    assert.equal(matches.length, 1);
    assert.equal(updatedMatches.length, 7);
    return { created: 1, updated: 0 };
  };

  const finalMatch = await instance.generarFinalParejasRotativas('J1', 'DX');

  assert.equal(finalMatch.ronda, 'Final');
  assert.deepEqual(finalMatch.idsA, ['f1', 'm1']);
  assert.deepEqual(finalMatch.idsB, ['f2', 'm2']);
  assert.equal(instance.partidos.length, 7);
  await assert.rejects(instance.generarFinalParejasRotativas('J1', 'DX'), /ya está creada/);
});

test('el código Apps Script embebido mantiene sintaxis JavaScript válida', () => {
  assert.doesNotThrow(() => new Function(APPS_SCRIPT_CODE));
  assert.match(APPS_SCRIPT_CODE, /ParejasRotativas/);
  assert.match(APPS_SCRIPT_CODE, /jornada\.parejasRotativas\s*\|\|\s*false/);
});
