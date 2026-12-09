import { definePlugin, defineRule, type ESTree } from 'vite-plus/lint/plugins';

const MAX_BOOLEAN_OPERANDS = 3;

/** Count only explicit short-circuit gates, including grouped/negated gates.
 * Comparisons and named predicate calls remain one readable operand. */
function booleanOperands(condition: ESTree.Node): number {
  if (condition.type === 'LogicalExpression' && (condition.operator === '&&' || condition.operator === '||')) {
    return booleanOperands(condition.left) + booleanOperands(condition.right);
  }
  if (
    condition.type === 'ParenthesizedExpression' ||
    condition.type === 'TSAsExpression' ||
    condition.type === 'TSTypeAssertion' ||
    condition.type === 'TSSatisfiesExpression' ||
    condition.type === 'TSNonNullExpression'
  ) {
    return booleanOperands(condition.expression);
  }
  if (condition.type === 'UnaryExpression' && condition.operator === '!') {
    return booleanOperands(condition.argument);
  }
  return 1;
}

const readableTernary = defineRule({
  meta: {
    type: 'suggestion',
    docs: { description: 'Keep ternary conditions short enough to read without reconstructing several gates.' },
    schema: [],
    messages: {
      complexCondition:
        'This ternary has more than three boolean operands. Name the condition or use explicit branches.',
    },
  },
  create(context) {
    return {
      ConditionalExpression(node) {
        if (booleanOperands(node.test) > MAX_BOOLEAN_OPERANDS) {
          context.report({ node: node.test, messageId: 'complexCondition' });
        }
      },
    };
  },
});

export default definePlugin({ meta: { name: 'boardsesh' }, rules: { 'readable-ternary': readableTernary } });
