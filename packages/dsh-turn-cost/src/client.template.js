/* Built from src/client.template.js + src/cost-core.mjs by src/build-client.mjs. */
window.__ModuleLoader__.load({
  id: '@local/dsh-turn-cost',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'turn-cost'

    const zh = {
      'cost.label': '预估费用（人民币）',
      'cost.unpriced': '暂无报价',
      'cost.insufficient': '用量信息不足',
      'cost.detail': '按 {asOf} 人民币价目估算，仅供参考，非账单。',
      'cost.detailWithNote': '按 {asOf} 人民币价目估算，仅供参考，非账单。{note}',
      'cost.detail.unpriced': '尚未配置该模型路由的人民币价目。',
      'cost.detail.unpricedRoutes': '尚未配置以下路由的人民币价目：{routes}。',
      'cost.detail.insufficient': '缺少可验证的逐次用量或路由，未估算费用。',
    }
    const en = {
      'cost.label': 'Estimated cost (CNY)',
      'cost.unpriced': 'No quote available',
      'cost.insufficient': 'Insufficient usage data',
      'cost.detail': 'Estimated from the {asOf} CNY price book. For reference only; not a bill.',
      'cost.detailWithNote': 'Estimated from the {asOf} CNY price book. For reference only; not a bill. {note}',
      'cost.detail.unpriced': 'No CNY rate is configured for this model route.',
      'cost.detail.unpricedRoutes': 'No CNY rate is configured for: {routes}.',
      'cost.detail.insufficient': 'Per-attempt usage or routing is incomplete, so no cost was estimated.',
    }

    /*__COST_CORE__*/

    const styles = {
      row: {
        display: 'grid',
        gridTemplateColumns: 'minmax(76px, auto) minmax(0, 1fr)',
        columnGap: '16px',
        marginTop: '6px',
        minWidth: 0,
        color: 'var(--dsw-alias-label-tertiary)',
      },
      label: { minWidth: 0 },
      value: {
        minWidth: 0,
        color: 'var(--dsw-alias-label-secondary)',
        fontVariantNumeric: 'tabular-nums',
        textAlign: 'right',
      },
      srOnly: {
        position: 'absolute',
        width: '1px',
        height: '1px',
        padding: 0,
        margin: '-1px',
        overflow: 'hidden',
        clip: 'rect(0, 0, 0, 0)',
        whiteSpace: 'nowrap',
        border: 0,
      },
    }

    function apply(ctx) {
      ctx.effect(() => ctx.locale.register(NS, {
        zh, en, ja: en, es: en, fr: en, de: en, ru: en, pt: en,
      }), 'turn-cost: dictionaries')

      const form = ctx.configForms.get(NS)
      const subscribe = (listener) => form.subscribe(listener)
      const getConfigSnapshot = () => form.getSnapshot()

      function TurnCostRow({ turn, usage, useProjection, t }) {
        const snapshot = React.useSyncExternalStore(subscribe, getConfigSnapshot, getConfigSnapshot)
        const projection = useProjection('turnTokenAttempts')
        const priceBook = React.useMemo(
          () => normalizePriceBook(snapshot.value),
          [snapshot.value],
        )
        const result = computeTurnCost({ turn, usage, projection, priceBook })

        let value
        let detail
        if (result.status === 'priced') {
          value = `≈ ${formatCnyAmount(result.numerator).text}`
          const asOf = result.asOf.join(', ')
          const note = result.notes.join(' ')
          detail = note.length > 0
            ? t('cost.detailWithNote', { asOf, note })
            : t('cost.detail', { asOf })
        } else if (result.status === 'unpriced') {
          value = t('cost.unpriced')
          detail = result.missingRoutes.length > 0
            ? t('cost.detail.unpricedRoutes', { routes: result.missingRoutes.join(', ') })
            : t('cost.detail.unpriced')
        } else {
          value = t('cost.insufficient')
          detail = t('cost.detail.insufficient')
        }

        return h('div', {
          'data-turn-cost': true,
          'data-turn-cost-status': result.status,
          role: 'group',
          tabIndex: 0,
          title: detail,
          style: styles.row,
        },
        h('span', { style: styles.label }, t('cost.label')),
        h('span', { style: styles.value }, value),
        h('span', { style: styles.srOnly }, detail))
      }

      ctx.slots.inject('conversation.chat.turnUsage.details', () => ctx.slots.register({
        name: 'conversation.chat.turnUsage.details',
        id: 'turn-cost',
        order: 0,
        locale: NS,
      }, TurnCostRow))
    }

    return { inject: ['slots', 'locale', 'configForms'], apply }
  },
})
