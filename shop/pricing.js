// One rounding/formatting policy for templates, placeholders and cart totals.
export const roundMoney = n => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
export function numberRo(value) {
  const n=roundMoney(value);
  return n.toLocaleString('ro-RO',{minimumFractionDigits:Number.isInteger(n)?0:2,maximumFractionDigits:2});
}
export const money = (n,currency='RON') => `${numberRo(n)} ${currency}`;
export function discountFor(facts,product) {
  return product && facts.discounts?.find(d=>d.products==='all'||Array.isArray(d.products)&&d.products.includes(product.slug));
}
export function unitPrice(facts,product) {
  const discount=discountFor(facts,product);
  return roundMoney(product.price*(1-(discount?.percent??0)/100));
}
export const subtotal = (items,facts) => roundMoney(items.reduce((sum,i)=>sum+unitPrice(facts,i.product)*i.qty,0));
export function optionLabel(product) {
  return product.option_label || (product.sizes?.length && product.sizes.every(s=>/^(?:\d+(?:[.,]\d+)?(?:\s*\([^)]*\))?|X{0,3}[SML]|X{1,3}L|XXS|OS|ONE SIZE|UNIC[ĂA]?)$/i.test(String(s).trim()))?'Mărime':'Variantă');
}
