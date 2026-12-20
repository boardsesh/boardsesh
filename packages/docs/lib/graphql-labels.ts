import type { DocsLanguage } from '@boardsesh/docs-links';

export interface GraphQLLabels {
  search: string;
  clear: string;
  operations: string;
  types: string;
  inputs: string;
  enums: string;
  others: string;
  full: string;
  empty: string;
}
export const GRAPHQL_LABELS: Record<DocsLanguage, GraphQLLabels> = {
  en: {
    search: 'Search types, fields and descriptions',
    clear: 'Clear search',
    operations: 'Operations',
    types: 'Types',
    inputs: 'Inputs',
    enums: 'Enums',
    others: 'Other definitions',
    full: 'Full schema',
    empty: 'No matching definitions',
  },
  es: {
    search: 'Buscar tipos, campos y descripciones',
    clear: 'Borrar búsqueda',
    operations: 'Operaciones',
    types: 'Tipos',
    inputs: 'Entradas',
    enums: 'Enumeraciones',
    others: 'Otras definiciones',
    full: 'Esquema completo',
    empty: 'No hay definiciones coincidentes',
  },
  fr: {
    search: 'Rechercher des types, champs et descriptions',
    clear: 'Effacer la recherche',
    operations: 'Opérations',
    types: 'Types',
    inputs: 'Entrées',
    enums: 'Énumérations',
    others: 'Autres définitions',
    full: 'Schéma complet',
    empty: 'Aucune définition correspondante',
  },
  de: {
    search: 'Typen, Felder und Beschreibungen suchen',
    clear: 'Suche löschen',
    operations: 'Operationen',
    types: 'Typen',
    inputs: 'Eingaben',
    enums: 'Aufzählungen',
    others: 'Weitere Definitionen',
    full: 'Vollständiges Schema',
    empty: 'Keine passenden Definitionen',
  },
  it: {
    search: 'Cerca tipi, campi e descrizioni',
    clear: 'Cancella ricerca',
    operations: 'Operazioni',
    types: 'Tipi',
    inputs: 'Input',
    enums: 'Enumerazioni',
    others: 'Altre definizioni',
    full: 'Schema completo',
    empty: 'Nessuna definizione corrispondente',
  },
  'zh-CN': {
    search: '搜索类型、字段和描述',
    clear: '清除搜索',
    operations: '操作',
    types: '类型',
    inputs: '输入',
    enums: '枚举',
    others: '其他定义',
    full: '完整架构',
    empty: '没有匹配的定义',
  },
};
