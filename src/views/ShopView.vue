<template>
  <!-- ClingNote in-app Shop: planners, notebooks and productivity books. Each item opens the store page
       in a new tab / the system browser; buying happens on the store. Amazon links use Dalton's Amazon Associates tag. -->
  <div class="shop-page" data-test="shop-page">
    <div class="shop-head">
      <button type="button" class="shop-back" aria-label="Back" data-test="shop-back" @click="goBack"><i class="fas fa-chevron-left" aria-hidden="true"></i></button>
      <h1 class="shop-title"><i class="fas fa-shopping-bag" aria-hidden="true"></i> Shop</h1>
    </div>
    <p class="shop-sub">Planners, notebooks, desk organizers and productivity books. Each item opens the store, where you can buy it.</p>
    <section v-for="cat in categories" :key="cat" class="shop-section">
      <h2 class="shop-cat">{{ cat }}</h2>
      <ul class="shop-list">
        <li v-for="item in itemsIn(cat)" :key="item.id">
          <a class="shop-item" :href="link(item)" target="_blank" :rel="item.affiliateUrl ? 'sponsored noopener noreferrer' : 'noopener noreferrer'" :data-test="'shop-item-' + item.id" :data-shop-url="link(item)">
            <span>{{ item.name }}</span>
            <i class="fas fa-external-link-alt" aria-hidden="true"></i>
          </a>
        </li>
      </ul>
    </section>
    <p v-if="hasAffiliate" class="shop-disclosure" data-test="shop-amazon-disclosure">As an Amazon Associate I earn from qualifying purchases.</p>
  </div>
</template>

<script>
import { SHOP_CATEGORIES, SHOP_ITEMS, shopHasAffiliateLinks, shopLink } from '@/config/shopItems';

export default {
  name: 'ShopView',
  data() {
    return { categories: SHOP_CATEGORIES, hasAffiliate: shopHasAffiliateLinks() };
  },
  methods: {
    itemsIn(cat) { return SHOP_ITEMS.filter((i) => i.category === cat); },
    link(item) { return shopLink(item); },
    goBack() {
      if (window.history.length > 1) this.$router.back();
      else this.$router.push('/home');
    },
  },
};
</script>

<style scoped>
.shop-page { max-width: 640px; margin: 0 auto; padding: 16px 16px 48px; color: #e8ecf5; }
.shop-head { display: flex; align-items: center; gap: 8px; }
.shop-back { width: 40px; height: 40px; border-radius: 20px; border: 0; background: transparent; color: inherit; font-size: 16px; cursor: pointer; }
.shop-title { font-size: 20px; font-weight: 700; margin: 0; display: flex; align-items: center; gap: 8px; }
.shop-title i { color: #8fb4ff; font-size: 17px; }
.shop-sub { color: #9aa6bf; font-size: 13px; margin: 6px 0 0 4px; }
.shop-section { margin-top: 18px; }
.shop-cat { font-size: 13px; font-weight: 700; letter-spacing: .04em; text-transform: uppercase; color: #8fb4ff; margin: 0 0 8px 4px; }
.shop-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.shop-item { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 12px 14px; border-radius: 12px; background: rgba(255,255,255,.04); border: 1px solid rgba(255,255,255,.08); color: inherit; text-decoration: none; font-size: 15px; }
.shop-item i { color: #9aa6bf; font-size: 12px; }
.shop-disclosure { color: #B4B8C1; font-size: 11px; line-height: 16px; text-align: center; margin: 20px 0 0; }
html[data-theme="light"] .shop-page,
html[data-theme="light"] .shop-item { color: #0F172A; }
html[data-theme="light"] .shop-back,
html[data-theme="light"] .shop-title { color: #0F172A; }
html[data-theme="light"] .shop-sub,
html[data-theme="light"] .shop-item i { color: #475569; }
html[data-theme="light"] .shop-cat,
html[data-theme="light"] .shop-title i { color: #1D4ED8; }
html[data-theme="light"] .shop-disclosure { color: #475569; }
.shop-item:hover { border-color: rgba(143,180,255,.5); }
</style>
