/*
 * dc.js — крошечный клиентский рендерер для статических макетов BaliKit.
 *
 * Понимает ту же разметку, что и дизайн-холст, в котором были сделаны макеты:
 *   {{выражение}}            — подстановка значения в текст или атрибут
 *   <sc-for list="{{xs}}" as="x"> ... </sc-for>   — цикл по массиву
 *   <sc-if value="{{cond}}"> ... </sc-if>          — условный блок
 *   onClick / onChange / onSubmit / onInput="{{fn}}" — обработчики событий
 *   <helmet> ... </helmet>  — содержимое переносится в <head>
 *
 * Благодаря этому логика экранов (class Component extends DCLogic) взята из
 * исходных макетов почти без изменений. Данные в макетах — заглушки.
 */
(function () {
  'use strict';

  // Прячем шаблон, пока он не отрисован (чтобы не мелькали «фигурные скобки»).
  var hideStyle = document.createElement('style');
  hideStyle.textContent = 'x-dc{display:block}x-dc:not([data-dc-ready]){visibility:hidden}';
  (document.head || document.documentElement).appendChild(hideStyle);

  function resolvePath(expr, scopes) {
    expr = (expr || '').trim();
    if (expr === '') return undefined;
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    if (expr === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr);
    if (expr[0] === "'" || expr[0] === '"') return expr.slice(1, -1);
    var parts = expr.split('.');
    var head = parts[0];
    var val, found = false;
    for (var i = scopes.length - 1; i >= 0; i--) {
      if (scopes[i] && Object.prototype.hasOwnProperty.call(scopes[i], head)) {
        val = scopes[i][head];
        found = true;
        break;
      }
    }
    if (!found) return undefined;
    for (var j = 1; j < parts.length; j++) {
      if (val == null) return undefined;
      val = val[parts[j]];
    }
    return val;
  }

  function hasBinding(s) { return /\{\{[^}]*\}\}/.test(s); }

  function singleExpr(s) {
    var m = ('' + s).match(/^\s*\{\{([^}]*)\}\}\s*$/);
    return m ? m[1] : null;
  }

  function interpolate(s, scopes) {
    return ('' + s).replace(/\{\{([^}]*)\}\}/g, function (_, e) {
      var v = resolvePath(e, scopes);
      return v == null ? '' : String(v);
    });
  }

  var EVENTS = { onclick: 'click', onchange: 'change', onsubmit: 'submit', oninput: 'input' };
  var BOOL = { checked: 1, disabled: 1, selected: 1, readonly: 1 };

  function processChildren(srcParent, target, scopes) {
    var nodes = srcParent.childNodes;
    for (var i = 0; i < nodes.length; i++) processNode(nodes[i], target, scopes);
  }

  function processNode(node, target, scopes) {
    if (node.nodeType === 3) { // текст
      var t = node.nodeValue;
      target.appendChild(document.createTextNode(hasBinding(t) ? interpolate(t, scopes) : t));
      return;
    }
    if (node.nodeType !== 1) return; // комментарии и прочее пропускаем

    var tag = node.localName.toLowerCase();

    if (tag === 'helmet') return; // уже перенесён в head

    if (tag === 'sc-if') {
      var cond = node.getAttribute('value');
      var e = cond != null ? singleExpr(cond) : null;
      var ok = e != null ? !!resolvePath(e, scopes) : !!cond;
      if (ok) processChildren(node, target, scopes);
      return;
    }

    if (tag === 'sc-for') {
      var listAttr = node.getAttribute('list');
      var as = node.getAttribute('as') || 'item';
      var le = listAttr != null ? singleExpr(listAttr) : null;
      var list = le != null ? resolvePath(le, scopes) : null;
      if (list && list.length) {
        for (var k = 0; k < list.length; k++) {
          var sc = {};
          sc[as] = list[k];
          scopes.push(sc);
          processChildren(node, target, scopes);
          scopes.pop();
        }
      }
      return;
    }

    // обычный элемент (с учётом пространства имён — важно для SVG)
    var el = document.createElementNS(node.namespaceURI, node.localName);
    var attrs = node.attributes;
    for (var a = 0; a < attrs.length; a++) {
      var name = attrs[a].name;
      var value = attrs[a].value;
      var lname = name.toLowerCase();
      if (lname.indexOf('hint-') === 0) continue;

      // dc-<attr>="{{...}}" — для числовых SVG-атрибутов (cx, r, x ...),
      // чтобы браузер не ругался на «{{...}}» в шаблоне до отрисовки.
      if (lname.indexOf('dc-') === 0) {
        var real = name.slice(3);
        el.setAttribute(real, hasBinding(value) ? interpolate(value, scopes) : value);
        continue;
      }

      if (EVENTS[lname]) {
        var ex = singleExpr(value);
        if (ex) {
          var fn = resolvePath(ex, scopes);
          if (typeof fn === 'function') {
            (function (f) {
              el.addEventListener(EVENTS[lname], function (evt) { f.call(null, evt); });
            })(fn);
          }
        }
        continue;
      }

      if (BOOL[lname] && hasBinding(value)) {
        var eb = singleExpr(value);
        var bv = eb != null ? resolvePath(eb, scopes) : false;
        if (bv) { el.setAttribute(lname, lname); try { el[lname] = true; } catch (e1) {} }
        else { try { el[lname] = false; } catch (e2) {} }
        continue;
      }

      if (lname === 'value' && hasBinding(value)) {
        var evv = singleExpr(value);
        var vv = evv != null ? resolvePath(evv, scopes) : interpolate(value, scopes);
        vv = vv == null ? '' : String(vv);
        el.setAttribute('value', vv);
        try { el.value = vv; } catch (e3) {}
        continue;
      }

      el.setAttribute(name, hasBinding(value) ? interpolate(value, scopes) : value);
    }

    processChildren(node, el, scopes);
    target.appendChild(el);
  }

  // Базовый класс логики экрана.
  function DCLogic(props) { this.props = props || {}; this.state = {}; }
  DCLogic.prototype.setState = function (patch) {
    for (var k in patch) if (Object.prototype.hasOwnProperty.call(patch, k)) this.state[k] = patch[k];
    this._render();
  };
  DCLogic.prototype._mount = function (xdc) {
    this._xdc = xdc;
    // helmet -> head
    var hs = xdc.getElementsByTagName('helmet');
    while (hs.length) {
      var h = hs[0];
      while (h.firstChild) document.head.appendChild(h.firstChild);
      h.parentNode.removeChild(h);
    }
    // забираем шаблон из x-dc, сам x-dc становится контейнером вывода
    this._tpl = document.createDocumentFragment();
    while (xdc.firstChild) this._tpl.appendChild(xdc.firstChild);
    this._render();
    xdc.setAttribute('data-dc-ready', '1');
  };
  DCLogic.prototype._render = function () {
    var vals = this.renderVals ? this.renderVals() : {};
    var frag = document.createDocumentFragment();
    processChildren(this._tpl, frag, [vals]);
    while (this._xdc.firstChild) this._xdc.removeChild(this._xdc.firstChild);
    this._xdc.appendChild(frag);
  };

  function boot() {
    var roots = document.querySelectorAll('x-dc');
    var scripts = document.querySelectorAll('script[type="text/dc-logic"]');
    for (var i = 0; i < roots.length; i++) {
      var code = scripts[i] ? scripts[i].textContent : null;
      if (!code) continue;
      try {
        var factory = new Function('DCLogic', code + '\n;return Component;');
        var Cls = factory(DCLogic);
        var inst = new Cls({});
        inst._mount(roots[i]);
      } catch (err) {
        if (window.console) console.error('dc.js: ошибка инициализации экрана', err);
      }
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
