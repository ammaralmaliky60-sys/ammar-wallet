/* Shared visual shortcuts; all buttons delegate to existing app actions. */
(function(WR){
  'use strict';
  WR.sectionShortcuts=(title,items)=>'<section class="card section-shortcuts"><header class="card-head"><h2>'+WR.safe(title)+'</h2></header><div class="section-shortcut-grid">'+items.map(([icon,label,action])=>'<button type="button" class="section-shortcut" data-action="'+WR.safe(action)+'">'+WR.icon(icon)+'<span>'+WR.safe(label)+'</span></button>').join('')+'</div></section>';
})(window.WR=window.WR||{});
