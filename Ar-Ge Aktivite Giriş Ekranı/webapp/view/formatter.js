sap.ui.define([], function () {
    "use strict";

    return {
        /**
         * Arama terimini metin içinde vurgular.
         * @param {string} sText Vurgulamanın yapılacağı metin.
         * @param {string} sSearchQuery Aranacak metin.
         * @returns {string} Vurgulanmış metin.
         */
        highlightText: function (sText, sSearchQuery) {
            if (!sSearchQuery) {
                return sText;
            }
            if (!sText) {
                return "";
            }
            var sEscapedQuery = sSearchQuery.replace(/[-\/\\^$*+?.()|[\]{}]/g, '\\$&');
            return sText.replace(new RegExp(sEscapedQuery, "gi"), "<strong>$&</strong>");
        },

        /**
         * Tarihi "dd.MM.yyyy" formatında döndürür. input Date veya date-string olabilir.
         */
        formatDate: function (vDate) {
            if (!vDate && vDate !== 0) {
                return "";
            }
            var oDate = (vDate instanceof Date) ? vDate : new Date(vDate);
            if (isNaN(oDate.getTime())) {
                return vDate;
            }
            var dd = String(oDate.getDate()).padStart(2, '0');
            var mm = String(oDate.getMonth() + 1).padStart(2, '0');
            var yyyy = oDate.getFullYear();
            return dd + '.' + mm + '.' + yyyy;
        },

        /**
         * Süre bilgisini daha okunaklı Türkçe formatına çevirir.
         * Örn: "1h" -> "1 Saat", "1h 15m" -> "1 Saat 15 dakika", "15m" -> "15 dakika"
         */
        formatDuration: function (sTime) {
            if (!sTime) return "";
            var s = String(sTime).trim();

            // Eğer format halihazırda '1h' veya '1h 15m' ise parse et
            var m = s.match(/(?:(\d+)h)?\s*(?:(\d+)m)?/);
            if (m) {
                var h = m[1] ? parseInt(m[1], 10) : 0;
                var min = m[2] ? parseInt(m[2], 10) : 0;
                var parts = [];
                if (h > 0) parts.push(h + ' Saat');
                if (min > 0) parts.push(min + ' dakika');
                if (parts.length > 0) return parts.join(' ');
                return '0 dakika';
            }

            // Fallback: eğer farklı bir format gelmişse olduğu gibi döndür
            return s;
        }
    };
});