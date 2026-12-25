import {
  Kind,
  print,
  visit,
  type ASTNode,
  type DocumentNode,
  type SelectionNode,
  type SelectionSetNode,
} from 'graphql';

/** The type that a selection set names itself: an inline fragment's or a fragment definition's. */
function namedTypeOf(parent: ASTNode | readonly ASTNode[] | undefined): string | undefined {
  return parent && 'typeCondition' in parent ? parent.typeCondition?.name.value : undefined;
}

/** Selections with the fields of an inline fragment in its place, when it is on no type or on `typeName`. */
function withoutPlainFragments(selections: readonly SelectionNode[], typeName: string | undefined): SelectionNode[] {
  return selections.flatMap((selection) => {
    if (selection.kind !== Kind.INLINE_FRAGMENT) {
      return [selection];
    }
    const fragmentType = selection.typeCondition?.name.value;
    return fragmentType === undefined || fragmentType === typeName
      ? withoutPlainFragments(selection.selectionSet.selections, typeName)
      : [selection];
  });
}

/**
 * The document as graphql-js's `OverlappingFieldsCanBeMergedRule` needs it. The
 * rule asks which fields share a name and which arguments are equal. This is a
 * shorter document with the same fields:
 *
 * - each text value becomes a number,
 * - the fields of an inline fragment that changes no type stand where it stood,
 * - and a selection that is repeated word for word stays once.
 *
 * The same documents are valid. The list of conflicts in one that is not can be
 * different from graphql-js's own, and each points at fields in the client's text.
 */
export function documentForMergeRule(document: DocumentNode): DocumentNode {
  const numbers = new Map<string, string>();
  /** The same number for the same text. */
  const numberOf = (text: string): string => {
    const number = numbers.get(text) ?? String(numbers.size);
    numbers.set(text, number);
    return number;
  };
  const selectionSetNumbers = new Map<SelectionSetNode, string>();
  /** The text of a selection. A selection set in it is written as its number. */
  const textOf = (selection: SelectionNode): string => {
    if (!('selectionSet' in selection) || !selection.selectionSet) {
      return print(selection);
    }
    const { selectionSet } = selection;
    const ownText = print({ ...selection, selectionSet: { ...selectionSet, selections: [] } });
    return `${ownText} { ${selectionSetNumbers.get(selectionSet)} }`;
  };

  return visit(document, {
    StringValue(node) {
      return { ...node, value: numberOf(node.value) };
    },
    SelectionSet: {
      enter(node, _key, parent) {
        return { ...node, selections: withoutPlainFragments(node.selections, namedTypeOf(parent)) };
      },
      leave(node) {
        const selectionsByText = new Map<string, SelectionNode>();
        for (const selection of node.selections) {
          const text = textOf(selection);
          if (!selectionsByText.has(text)) {
            selectionsByText.set(text, selection);
          }
        }
        const selectionSet: SelectionSetNode = { ...node, selections: [...selectionsByText.values()] };
        selectionSetNumbers.set(selectionSet, numberOf([...selectionsByText.keys()].join(' ')));
        return selectionSet;
      },
    },
  });
}
