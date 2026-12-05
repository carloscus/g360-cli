/**
 * Normalizador puro de configuración de modelos (v1 y v2).
 * Sin imports: solo transformaciones deterministas sobre el objeto recibido.
 *
 * - normalizeFallbacks(data): entrada raíz (v1: arreglos; v2: {version, roles}).
 * - normalizeV1(data): objeto raíz cuyos valores son arreglos de modelos.
 * - normalizeV2(roles): mapa rol -> {primary, fallbacks}.
 */
function normalizeFallbacks(data) {
  if (data === null || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Estructura de configuración de modelos no reconocida');
  }

  // v2: objeto raíz con version: 2 y propiedad roles
  if (data.version === 2) {
    if (!data.roles || typeof data.roles !== 'object' || Array.isArray(data.roles)) {
      throw new Error('Estructura de configuración de modelos no reconocida');
    }
    return normalizeV2(data.roles);
  }

  // Versión declarada que no es 2 (AD-5 con precisión V-5)
  if (data.version !== undefined && data.version !== 2) {
    throw new Error(`Versión de configuración no soportada: ${JSON.stringify(data.version)}`);
  }

  // v1: objeto raíz con roles cuyos valores son arreglos
  const entries = Object.entries(data);
  if (entries.length === 0) {
    throw new Error('Estructura de configuración de modelos no reconocida');
  }

  // Validar que todos los valores sean arreglos antes de normalizar
  for (const [role, models] of entries) {
    if (!Array.isArray(models)) {
      throw new Error(`Rol '${role}' debe tener un arreglo de modelos no vacío`);
    }
  }

  return normalizeV1(data);
}

function normalizeV1(data) {
  const result = {};
  for (const [role, models] of Object.entries(data)) {
    if (!Array.isArray(models) || models.length === 0) {
      throw new Error(`Rol '${role}' debe tener un arreglo de modelos no vacío`);
    }
    for (const m of models) {
      if (typeof m !== 'string') {
        throw new Error(`Rol '${role}': modelo inválido '${m}'`);
      }
      if (m === '') {
        throw new Error(`Rol '${role}': modelo inválido '${m}'`);
      }
      if (m !== m.trim()) {
        throw new Error(`Rol '${role}': modelo inválido (con espacios) '${m}'`);
      }
    }
    result[role] = [...models];
  }
  return result;
}

function normalizeV2(roles) {
  const entries = Object.entries(roles);
  if (entries.length === 0) {
    throw new Error('al menos un rol');
  }

  const result = {};
  for (const [role, config] of entries) {
    if (typeof config !== 'object' || config === null || Array.isArray(config)) {
      throw new Error(`Rol '${role}' en v2 debe ser un objeto con primary y fallbacks`);
    }

    const { primary, fallbacks } = config;

    if (typeof primary !== 'string') {
      throw new Error(`Rol '${role}' v2: primary debe ser string no vacío`);
    }
    if (primary === '') {
      throw new Error(`Rol '${role}' v2: primary debe ser string no vacío`);
    }
    if (primary !== primary.trim()) {
      throw new Error(`Rol '${role}' v2: modelo inválido (con espacios) '${primary}'`);
    }

    if (!Array.isArray(fallbacks)) {
      throw new Error(`Rol '${role}' v2: fallbacks debe ser un arreglo`);
    }

    // No duplicar primary dentro de fallbacks
    if (fallbacks.includes(primary)) {
      throw new Error(`Rol '${role}' v2: primary no debe repetirse en fallbacks`);
    }

    for (const fb of fallbacks) {
      if (typeof fb !== 'string') {
        throw new Error(`Rol '${role}' v2: fallback inválido '${fb}'`);
      }
      if (fb === '') {
        throw new Error(`Rol '${role}' v2: fallback inválido '${fb}'`);
      }
      if (fb !== fb.trim()) {
        throw new Error(`Rol '${role}' v2: modelo inválido (con espacios) '${fb}'`);
      }
    }

    result[role] = [primary, ...fallbacks];
  }
  return result;
}

export { normalizeFallbacks, normalizeV1, normalizeV2 };
