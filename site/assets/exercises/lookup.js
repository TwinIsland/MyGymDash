/*
 * Movement-name -> asset lookup for MyGymDash.
 * Generated data lives in map.json (built by tools/build_assets.py).
 *
 *   const assets = await ExerciseAssets.load('assets/');   // base URL of site/assets/
 *   const a = assets.lookup('杠铃卧推');
 *   // a = { name, group, groupLabel, icon, iconUrl, figureUrl,
 *   //       primary:[muscle ids], secondary:[...], slug, gifUrl, imgUrl, titleEn }
 *
 * Order: exact name -> regex rules (first match) -> fallback. Never throws on
 * unknown names; returns the fallback (barbell icon, no demo).
 */
(function (global) {
  'use strict';

  function compile(map, base) {
    var rules = map.rules.map(function (r) {
      var re;
      try { re = new RegExp(r.pattern, r.flags || ''); } catch (e) { re = null; }
      return Object.assign({ re: re }, r);
    });
    var cache = Object.create(null);

    function build(name, r) {
      var g = map.groups[r.group] || map.groups.other || {};
      var ex = r.slug ? map.exercises[r.slug] : null;
      return {
        name: name,
        group: r.group,
        groupLabel: g.label || '',
        icon: r.icon,
        iconUrl: base + 'icons/' + r.icon + '.svg',
        figureUrl: g.figure ? base + g.figure : null,
        primary: r.primary || [],
        secondary: r.secondary || [],
        slug: ex ? r.slug : null,
        gifUrl: ex ? base + ex.gif : null,
        imgUrl: ex ? base + ex.img : null,
        titleEn: ex ? ex.title_en : null
      };
    }

    function lookup(name) {
      name = String(name == null ? '' : name);
      if (name in cache) return cache[name];
      var key = name.replace(/\s+/g, '');
      var idx = map.exact[name];
      if (idx === undefined) {
        for (var i = 0; i < rules.length; i++) {
          if (rules[i].re && rules[i].re.test(key)) { idx = i; break; }
        }
      }
      var res = build(name, idx === undefined ? map.fallback : rules[idx]);
      cache[name] = res;
      return res;
    }

    return { map: map, lookup: lookup };
  }

  function load(base) {
    base = base || 'assets/';
    if (base.slice(-1) !== '/') base += '/';
    return fetch(base + 'exercises/map.json')
      .then(function (r) { if (!r.ok) throw new Error('map.json ' + r.status); return r.json(); })
      .then(function (map) { return compile(map, base); });
  }

  global.ExerciseAssets = { load: load, compile: compile };
})(typeof window !== 'undefined' ? window : globalThis);
