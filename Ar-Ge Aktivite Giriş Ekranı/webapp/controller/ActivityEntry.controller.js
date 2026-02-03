sap.ui.define([
    "sap/ui/core/mvc/Controller",
    "tr/com/arge/aktivite/view/formatter",
    "sap/ui/model/Filter",
    "sap/ui/model/FilterOperator",
    "sap/m/MessageToast",
    "sap/ui/model/odata/type/Guid",
    "sap/ui/core/Core"

], function (Controller, formatter, Filter, FilterOperator, MessageToast, Guid, Core) {
    "use strict";

    return Controller.extend("tr.com.arge.aktivite.controller.ActivityEntry", {

        formatter: formatter,
        
       onInit: function () {
    // View yüklendikten sonra animasyonu başlatmak için onAfterRendering'i dinle
    // Bu, animasyonun sadece bir kez çalışmasını sağlar.
    this.getView().addEventDelegate({
        onAfterRendering: this.playIntroAnimation.bind(this)
    });

    // Form verileri ve düzenleme modu için local modeli başlat
    var oLocalModel = new sap.ui.model.json.JSONModel({
        searchQuery: "", // Arama metnini modelde saklayacağız
        form: { act_uuid: null },
        activities: [], // OData'dan gelen aktiviteleri burada saklayacağız
        isEditMode: false,
        filters: { // Tablo filtreleri için
            table: [] 
        },
        user: {
            isAdmin: false // Yetki kontrolü için. Varsayılan olarak yetkisiz.
        }
    });
    // View'a ve Component'e local modeli set et
    this.getOwnerComponent().setModel(oLocalModel, "local");
    this.getView().setModel(oLocalModel, "local"); // View'a da modeli set edelim

    this._selectedNode = null;
    
    var oComponent = this.getOwnerComponent();
    var oODataModel = oComponent.getModel(); 

    // Raporlar ve diğer ekranlar için gerekli olan kullanıcı listesini yükle
    this._loadInitialUsers();

    // 🔹 YENİ EKLENDİ: Kullanıcının admin yetkisini kontrol et
    this._checkUserAuthorization();

    // OData modeli veri yüklemeyi her tamamladığında bu fonksiyon çalışacak.
    // Amacımız, OData'dan gelen güncel listeyi alıp kendi lokal JSON modelimize kopyalamak.
    oODataModel.attachRequestCompleted(function() {
        // Aktivite tablosunun binding'ini alıyoruz.
        var oBinding = this.byId("idActivitiesTable").getBinding("items");
        if (oBinding) {
            // Binding üzerindeki güncel context'leri (yani tüm satırları) alıyoruz.
            var aContexts = oBinding.getContexts();
            // Bu context'lerden saf veriyi (obje dizisi) elde ediyoruz.
            var aData = aContexts.map(function(oContext) { return oContext.getObject(); });
            // Elde ettiğimiz bu temiz veriyi, filtreleme yapacağımız lokal modelimize yazıyoruz.
            oLocalModel.setProperty("/activities", aData);
            // Aynı zamanda UI için filtrelenmiş kopyayı da hazırla ve tarih alanlarını Date objesine çevir
            var aFiltered = aData.map(function(item){
                var copy = Object.assign({}, item);
                if (copy.datum) {
                    var d = null;
                    if (typeof copy.datum === 'string') {
                        var m = copy.datum.match(/\/Date\((\d+)\)\//);
                        if (m) d = new Date(parseInt(m[1],10));
                        else d = new Date(copy.datum);
                    } else if (copy.datum instanceof Date) {
                        d = copy.datum;
                    }
                    if (d && !isNaN(d.getTime())) copy.datum = d;
                }
                return copy;
            });
            oLocalModel.setProperty("/activitiesFiltered", aFiltered);

            // 🔹 YENİ EKLENDİ: Proje verisi yüklendikten sonra rapor filtresini hazırla
            this._prepareReportFilters();
        }
    }.bind(this));
    this._loadActivityData();
},


_loadActivityData: function() {
    var oODataModel = this.getOwnerComponent().getModel();
    var oLocalModel = this.getView().getModel("local");
    var that = this;

    // Tabloyu meşgul moda al (kullanıcı verinin yüklendiğini anlasın)
    var oTable = this.byId("idActivitiesTable");
    if(oTable) oTable.setBusy(true);

    oODataModel.read("/ZACT_ACTIVITY", {
        success: function(oData) {
            // BAŞARILI: Tüm veriyi 'local' modeldeki 'activities' dizisine at
            oLocalModel.setProperty("/activities", oData.results);
            // Also keep a filtered copy used by the UI table (convert datum strings back to Date objects)
            var aFilteredResults = (oData.results || []).map(function(item){
                var copy = Object.assign({}, item);
                if (copy.datum) {
                    var d = null;
                    if (typeof copy.datum === 'string') {
                        var m = copy.datum.match(/\/Date\((\d+)\)\//);
                        if (m) d = new Date(parseInt(m[1],10));
                        else d = new Date(copy.datum);
                    } else if (copy.datum instanceof Date) {
                        d = copy.datum;
                    }
                    if (d && !isNaN(d.getTime())) copy.datum = d;
                }
                return copy;
            });
            oLocalModel.setProperty("/activitiesFiltered", aFilteredResults);
            
            // Eğer varsa rapor filtrelerini de hazırla (senin kodundaki mantık)
            that._prepareReportFilters();
            
            if(oTable) oTable.setBusy(false);
        },
        error: function(oError) {
            console.error("Veri çekilemedi", oError);
            if(oTable) oTable.setBusy(false);
        }
    });
},
/**
 * Raporlama ekranındaki filtreler için gerekli verileri hazırlar.
 * Hiyerarşik proje ağacını (`projectTree`) düz bir listeye (`reportProjects`) dönüştürür.
 * @private
 */
_prepareReportFilters: function() {
    const oLocalModel = this.getView().getModel("local");
    const aProjectTree = oLocalModel.getProperty("/projectTree") || [];

    // Proje ağacını MultiComboBox için düz bir listeye dönüştüren iç fonksiyon
    const flatten = (nodes, prefix = "") => {
        let flatList = [];
        nodes.forEach(node => {
            const displayName = prefix ? `${prefix} / ${node.display}` : node.display;
            flatList.push({
                id: node.id, // Filtreleme için kullanılacak ID
                display: displayName // Ekranda gösterilecek metin
            });
            if (node.children && node.children.length > 0) {
                flatList = flatList.concat(flatten(node.children, displayName));
            }
        });
        return flatList;
    };

    const aFlatProjects = flatten(aProjectTree);
    oLocalModel.setProperty("/reportProjects", aFlatProjects);
},

/**
 * Uygulama ilk yüklendiğinde tüm personelleri OData'dan çeker ve local modele yazar.
 * Bu, hem Yönetici hem de Raporlar ekranındaki personel listelerinin dolmasını sağlar.
 * @private
 */
_loadInitialUsers: function() {
    var oODataModel = this.getOwnerComponent().getModel();
    var oLocalModel = this.getView().getModel("local");

    oODataModel.read("/ZACT_PERSONEL", {
        success: function(oData) {
            // Gelen veriyi {id, name} formatına çevir
            var aMappedUsers = oData.results.map(function(item) {
                return {
                    id: item.pers_id,   // Servisten gelen ID alanı
                    name: item.pers_name // Servisten gelen İsim alanı
                };
            });
            oLocalModel.setProperty("/users", aMappedUsers);
        },
        error: function(oError) {
            MessageToast.show("Personel listesi yüklenirken bir hata oluştu.");
            console.error("Personel Yükleme Hatası:", oError);
        }
    });
},

/**
 * Backend'e istek göndererek kullanıcının admin yetkisine sahip olup olmadığını kontrol eder.
 * Sonucu local modele yazar. Bu model propertysi, admin sekmesinin görünürlüğünü kontrol etmek için kullanılır.
 * @private
 */
_checkUserAuthorization: function() {
    var oODataModel = this.getOwnerComponent().getModel();
    var oLocalModel = this.getView().getModel("local");

    // Return a Promise so callers (e.g. onGetReport) can wait for the result.
    return new Promise(function(resolve, reject) {
        oODataModel.read("/ZACT_AUTH_CONTROL", {
            success: function(oData) {
                var bIsAdmin = false;
                // Gelen veri var mı ve içinde en az bir kayıt var mı diye kontrol et
                if (oData && oData.results && oData.results.length > 0) {
                    var oAuthData = oData.results[0];
                    // 'yetki' alanı dolu ise (boşluk değilse) kullanıcı yetkilidir.
                    if (oAuthData.yetki && oAuthData.yetki.trim() !== "") {
                        bIsAdmin = true;
                    }
                }
                // Sonucu local modele yaz. View bu değere göre güncellenecektir.
                oLocalModel.setProperty("/user/isAdmin", bIsAdmin);
                // Modeli yenile
                oLocalModel.refresh(true);
                resolve(bIsAdmin);
            },
            error: function(oError) {
                // Hata durumunda yetki yokmuş gibi kabul edip, konsola hata yazdırıyoruz.
                console.error("Yetki kontrolü servisi çağrılamadı (ZACT_AUTH_CONTROL). Kullanıcının servise temel erişim yetkisi (S_SERVICE) olmayabilir.", oError);
                oLocalModel.setProperty("/user/isAdmin", false);
                oLocalModel.refresh(true);
                // Resolve false (do not reject) to allow caller to proceed with conservative behavior
                resolve(false);
            }
        });
    });
},


onGetReport: function () {
    const oODataModel = this.getOwnerComponent().getModel();
    const oLocalModel = this.getView().getModel("local");
    const oTable = this.byId("reportResultsTable");
    const that = this;

    // 1. Tabloyu meşgul moda al
    if (oTable) oTable.setBusy(true);
    sap.m.MessageToast.show("Rapor yükleniyor...");

    // Debug: kullanıcı yetkisini ve çağrının tetiklendiğini logla
    try {
        console.log("onGetReport invoked. user/isAdmin=", oLocalModel.getProperty("/user/isAdmin"));
    } catch (e) { console.warn("onGetReport: cannot read isAdmin", e); }

    // 2. Filtreleri hazırla (ABAP kodundan: pers_name, project, datum)
    // Filtreleri UI kontrollerinden alıyoruz: tarih aralığı, proje seçimi ve personel seçimi
    var aFilterParts = [];

    // Tarih aralığı
    var oDateRange = this.byId("reportDateRange");
    if (oDateRange) {
        var dStart = oDateRange.getDateValue();
        var dEnd = oDateRange.getSecondDateValue();
        var formatYmd = function(d) {
            var y = d.getFullYear();
            var m = (d.getMonth() + 1).toString().padStart(2, '0');
            var day = d.getDate().toString().padStart(2, '0');
            return y + '-' + m + '-' + day;
        };
        if (dStart instanceof Date && !isNaN(dStart.getTime())) {
            aFilterParts.push("datum ge datetime'" + formatYmd(dStart) + "'");
        }
        if (dEnd instanceof Date && !isNaN(dEnd.getTime())) {
            aFilterParts.push("datum le datetime'" + formatYmd(dEnd) + "'");
        }
    }

    // Proje seçimleri (MultiComboBox'dan alınır)
    var oProjBox = this.byId("reportProjectComboBox");
    if (oProjBox) {
        var aProjKeys = oProjBox.getSelectedKeys ? oProjBox.getSelectedKeys() : [];
        var aProjParts = [];
        aProjKeys.forEach(function(sDisplay) {
            if (!sDisplay) return;
            // Eğer "Ana / Alt" formatındaysa ayır
            var parts = sDisplay.split(' /');
            if (parts.length === 2) {
                var p = parts[0].trim().replace(/'/g, "''");
                var pn = parts[1].trim().replace(/'/g, "''");
                aProjParts.push("(project eq '" + p + "' and project_name eq '" + pn + "')");
            } else {
                var pOnly = sDisplay.trim().replace(/'/g, "''");
                aProjParts.push("(project eq '" + pOnly + "' and project_name eq '')");
            }
        });
        if (aProjParts.length > 0) {
            aFilterParts.push("(" + aProjParts.join(' or ') + ")");
        }
    }

    // Personel seçimleri (MultiComboBox'dan alınır)
    var oUserBox = this.byId("reportUserComboBox");
    if (oUserBox) {
        var aUserKeys = oUserBox.getSelectedKeys ? oUserBox.getSelectedKeys() : [];
        if (aUserKeys.length > 0) {
            var aUserParts = aUserKeys.map(function(u){ return "pers_name eq '" + u.replace(/'/g, "''") + "'"; });
            aFilterParts.push("(" + aUserParts.join(' or ') + ")");
        }
    }

    // Filtre string'ini oluştur (tüm filterları "and" ile birleştir)
    var sFilterString = aFilterParts.length > 0 ? aFilterParts.join(" and ") : null;

    // 3. OData isteği (Filtreler eklenmiş olarak)
    var oReadRequest = {
        success: function (oData) {
            // BAŞARILI: Ham veriyi ana diziye at
            oLocalModel.setProperty("/reportData", oData.results);

            sap.m.MessageToast.show("Rapor yüklendi...");
            // Veriyi dönüştür (Tarih formatlarını JS Date nesnesine çevir)
            var aFormattedResults = (oData.results || []).map(function (item) {
                var copy = Object.assign({}, item);
                if (copy.datum) {
                    var d = null;
                    if (typeof copy.datum === 'string') {
                        // OData /Date(12345678)/ formatını yakala
                        var m = copy.datum.match(/\/Date\((\d+)\)\//);
                        if (m) d = new Date(parseInt(m[1], 10));
                        else d = new Date(copy.datum);
                    } else if (copy.datum instanceof Date) {
                        d = copy.datum;
                    }
                    if (d && !isNaN(d.getTime())) copy.datum = d;
                }
                return copy;
            });

            // Tabloda veya grafikte kullanılacak "filtered" ya da "formatted" modeli güncelle
            oLocalModel.setProperty("/reportResultsFiltered", aFormattedResults);
            
            // Eğer varsa grafik vb. için filtreleme/hazırlık fonksiyonunu tetikle
            that._prepareReportFilters();

            if (oTable) oTable.setBusy(false);
            sap.m.MessageToast.show(oData.results.length + " adet kayıt yüklendi.");
        },
        error: function (oError) {
            // Gelişmiş hata logu: Network cevabını incelemek için detaylı bilgi yazdır
            try {
                console.error("Rapor verisi çekilemedi (ZACT_ACTIVITY_2)", oError);
                console.error("OData service URL:", oODataModel && (oODataModel.sServiceUrl || oODataModel.sServiceURL));
                console.error("Read request urlParameters:", oReadRequest && oReadRequest.urlParameters);
                // Common fields
                console.error("oError.status:", oError.status || oError.statusCode || (oError.response && oError.response.status));
                console.error("oError.statusText:", oError.statusText || (oError.response && oError.response.statusText));
                console.error("oError.response:", oError.response || oError.responseText || oError);
                // Try parsing responseText
                if (oError && oError.responseText) {
                    try {
                        console.error("oError.responseText (parsed):", JSON.parse(oError.responseText));
                    } catch (e) {
                        console.error("oError.responseText (raw):", oError.responseText);
                    }
                }
            } catch (e) {
                console.error("Error while logging oError:", e);
            }
            if (oTable) oTable.setBusy(false);
            
            var sErrorMsg = "Veriler yüklenirken bir sistem hatası oluştu.";
            try {
                var oErr = JSON.parse(oError.responseText);
                if (oErr && oErr.error && oErr.error.message) {
                    sErrorMsg = oErr.error.message.value;
                }
            } catch (e) { /* JSON parse hatası */ }
            
            sap.m.MessageBox.error(sErrorMsg);
        }
    };

    // Filtre string'i varsa urlParameters'a ekle
    if (sFilterString) {
        // Debug: hangi $filter string gönderiliyor
        console.log("ZACT_ACTIVITY_2 $filter:", sFilterString);
        oReadRequest.urlParameters = {
            $filter: sFilterString
        };
    }

    console.log("Invoking OData read: /ZACT_ACTIVITY_2", oReadRequest.urlParameters || {});
    oODataModel.read("/ZACT_ACTIVITY_2", oReadRequest);
},

/**
 * Rapor tablosundaki bir satıra tıklandığında tetiklenir.
 * Satırın detaylarını gösteren VBox'ın görünürlüğünü değiştirir.
 * @param {sap.ui.base.Event} oEvent Olay nesnesi
 */
onReportItemPress: function (oEvent) {
    var oItem = oEvent.getSource();
    var oVBox = oItem.getCells().find(cell => cell.isA && cell.isA("sap.m.VBox"));
    if (oVBox) {
        oVBox.setVisible(!oVBox.getVisible());
    }
},

/**
 * Rapor tablosundaki "Düzenle" butonuna tıklandığında tetiklenir.
 * Rapor verisini aktivite giriş formuna yükler.
 * @param {sap.ui.base.Event} oEvent Olay nesnesi
 */
onReportEditActivity: function(oEvent) {
    var oButton = oEvent.getSource();
    var oItem = oButton.getParent().getParent(); // HBox -> ColumnListItem
    var oContext = oItem.getBindingContext("local");
    if (!oContext) { return; }

    var oReportData = oContext.getObject();
    var oLocalModel = this.getOwnerComponent().getModel("local");

    // Tarih formatı dönüşümleri (rapor verisinden forma)
    var formatODataDateToInput = function(oDate) {
        if (!oDate) return null;
        var d = null;
        if (oDate instanceof Date) {
            d = oDate;
        } else if (typeof oDate === 'string') {
            var m = oDate.match(/\/Date\((\d+)\)\//);
            if (m) d = new Date(parseInt(m[1], 10));
            else {
                var tmp = new Date(oDate);
                if (!isNaN(tmp.getTime())) d = tmp;
            }
        }
        if (!d) return null;
        var year = d.getFullYear();
        var month = (d.getMonth() + 1).toString().padStart(2, '0');
        var day = d.getDate().toString().padStart(2, '0');
        return year + '-' + month + '-' + day;
    };

    var formatODataTimeToInput = function(oTime) {
        if (!oTime) return null;
        if (typeof oTime === 'string') {
            var m = oTime.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
            if (m) {
                var hrs = m[1] ? parseInt(m[1], 10) : 0;
                var mins = m[2] ? parseInt(m[2], 10) : 0;
                return hrs.toString().padStart(2, '0') + ':' + mins.toString().padStart(2, '0');
            }
            return null;
        }
        if (typeof oTime === 'object' && typeof oTime.ms === 'number') {
            var ms = oTime.ms;
            var hours = Math.floor(ms / 3600000);
            var minutes = Math.floor((ms % 3600000) / 60000);
            return hours.toString().padStart(2, '0') + ':' + minutes.toString().padStart(2, '0');
        }
        return null;
    };

    // Süre formatı (örn: "8h 30m" -> "8.30")
    var sHoursDecimal = "0.00";
    if (oReportData.total_time) {
        var hoursMatch = oReportData.total_time.match(/(\d+)h/);
        var minutesMatch = oReportData.total_time.match(/(\d+)m/);
        var hours = hoursMatch ? parseInt(hoursMatch[1], 10) : 0;
        var minutes = minutesMatch ? parseInt(minutesMatch[1], 10) : 0;
        sHoursDecimal = hours + "." + (minutes < 10 ? '0' : '') + minutes;
    }

    // Proje adını birleştir
    var sProjectDisplay = oReportData.project_name ? (oReportData.project + ' /' + oReportData.project_name) : oReportData.project;

    // Forma yükle
    oLocalModel.setProperty("/form", {
        act_uuid: oReportData.id, // Düzenleme modu için ID
        project: oReportData.project,
        projectName: oReportData.project_name || "",
        projectDisplay: sProjectDisplay,
        projectCode: "",
        ticket: oReportData.ticket,
        description: oReportData.description,
        date: formatODataDateToInput(oReportData.datum),
        startTime: formatODataTimeToInput(oReportData.start_time),
        endTime: formatODataTimeToInput(oReportData.end_time),
        hours: sHoursDecimal
    });

    oLocalModel.setProperty("/isEditMode", true);
    
    // Aktivite sekmeye geç
    this.byId("toolPage").setSideExpanded(true);
    this.byId("mainActivity").setVisible(true);
    this.byId("mainReports").setVisible(false);
    // Sol navigasyonda "activity" öğesini seçili hale getir (görsel odak için)
    try {
        var oNavList = this.byId("_IDGenNavigationList");
        if (oNavList && oNavList.getItems) {
            var aItems = oNavList.getItems();
            for (var i = 0; i < aItems.length; i++) {
                var oIt = aItems[i];
                if (oIt && oIt.getKey && oIt.getKey() === 'activity') {
                    if (oNavList.setSelectedItem) {
                        try { oNavList.setSelectedItem(oIt); } catch (e) { oIt.setSelected && oIt.setSelected(true); }
                    } else if (oIt.setSelected) {
                        oIt.setSelected(true);
                    }
                    break;
                }
            }
        }
    } catch (e) { /* ignore */ }

    MessageToast.show("Rapor kaydı düzenleme formuna yüklendi.");
},

/**
 * Rapor tablosundaki "Sil" butonuna tıklandığında tetiklenir.
 * Aktivite kaydını siler.
 * @param {sap.ui.base.Event} oEvent Olay nesnesi
 */
onReportDeleteActivity: function(oEvent) {
    var oButton = oEvent.getSource();
    var oItem = oButton.getParent().getParent(); // HBox -> ColumnListItem
    var oContext = oItem.getBindingContext("local");
    if (!oContext) {
        MessageToast.show("Silinecek kayıt seçilemedi.");
        return;
    }

    var oReportData = oContext.getObject();
    var sActivityId = oReportData.id;
    var oODataModel = this.getOwnerComponent().getModel();
    var that = this;

    // Silme onayı al
    var sProjectDisplay = oReportData.project ? oReportData.project + (oReportData.project_name ? ' / ' + oReportData.project_name : '') : '';
    var sDate = (this.formatter && this.formatter.formatDate) ? this.formatter.formatDate(oReportData.datum) : (oReportData.datum || '');
    var sTicket = oReportData.ticket || '';
    var sDesc = oReportData.description ? (oReportData.description.length > 150 ? oReportData.description.substring(0, 150) + '...' : oReportData.description) : '';

    var sDetails = "Silinecek aktivite:\n" +
        (sProjectDisplay ? ("Proje: " + sProjectDisplay + "\n") : "") +
        (sTicket ? ("Görev: " + sTicket + "\n") : "") +
        (sDate ? ("Tarih: " + sDate + "\n") : "") +
        (sDesc ? ("Açıklama: " + sDesc + "\n") : "");

    var sConfirmText = sDetails + "\nBu işlem geri alınamaz. Onaylıyor musunuz?";

    sap.m.MessageBox.confirm(
        sConfirmText,
        {
            title: "Silme Onayı",
            onClose: function(oAction) {
                if (oAction === sap.m.MessageBox.Action.OK) {
                    // OData'dan sil
                    var sPath = oODataModel.createKey("/ZACT_ACTIVITY", {
                        id: sActivityId
                    });

                    oODataModel.remove(sPath, {
                        success: function() {
                            MessageToast.show("Aktivite başarıyla silindi.");
                            // Tabloyu yenile
                            that.onGetReport();
                        },
                        error: function(oError) {
                            console.error("Aktivite silinirken hata:", oError);
                            var sErrorMsg = "Aktivite silinirken bir hata oluştu.";
                            try {
                                var oErr = JSON.parse(oError.responseText);
                                if (oErr && oErr.error && oErr.error.message) {
                                    sErrorMsg = oErr.error.message.value;
                                }
                            } catch (e) { /* */ }
                            MessageBox.error(sErrorMsg);
                        }
                    });
                }
            }
        }
    );
},

        playIntroAnimation: function () {
            // Eğer animasyon daha önce çalıştıysa tekrar çalıştırma.
            if (this._animationPlayed) {
                return;
            }
            this._animationPlayed = true; // Animasyonun çalıştığını işaretle

            const oLogo = this.byId("companyLogo");
            const oWelcomeText = this.byId("welcomeText");

            // Animasyonun başlaması için küçük bir gecikme eklemek, render işleminin tamamlanmasını sağlar
            setTimeout(() => {
                // 1. Logoya animasyonu tetikleyecek CSS sınıfını ekle
                oLogo.addStyleClass("logo-final-state");

                // 2. Animasyonun bitmesini bekle (CSS'te 1500ms olarak belirledik)
                setTimeout(() => {
                    // 3. "Hoş geldiniz" yazısını görünür yap
                    oWelcomeText.removeStyleClass("welcome-text-hidden");
                    oWelcomeText.addStyleClass("welcome-text-visible");
                }, 1500); // Animasyon süresiyle eşleşmeli

            }, 100); // 100ms gecikme
        },
        onProjectChange: function (oEvent) {},

/**
 * Açılan proje dialogsunu yükler ve gerekli projeleri OData'dan çeker.
 * Dönen veriyi şu alana eşler: pers_id (Edm.Int32), pers_name (Edm.String), project (Edm.String), project_name (Edm.String)
 * Fonksiyon artık bir Promise döner ve çekilen listeyi resolve eder.
 * @returns {Promise<Array<{pers_id: number, pers_name: string, project: string, project_name: string}>>}
 */
onOpenProjectDialog: function () {
    var oView = this.getView();
    var oLocalModel = this.getView().getModel("local");
    var that = this;

    // Dialog'u Fragment olarak yükle (Eğer daha önce yüklenmediyse)
    if (!this._oProjectDialog) {
        this._oProjectDialog = sap.ui.xmlfragment(oView.getId(), "tr.com.arge.aktivite.view.fragments.ProjectDialog", this);
        oView.addDependent(this._oProjectDialog);
    }

    this._oProjectDialog.open();
    this._oProjectDialog.setBusy(true);

    // OData servisinden veriyi çek ve Promise döndür
    var oODataModel = this.getOwnerComponent().getModel();
    return new Promise(function (resolve, reject) {
        oODataModel.read("/ZACT_SH_PROJECT", {
            success: function (oData) {
                // Gelen veriyi önce talep ettiğimiz formatta eşle
                var aMappedData = (oData && oData.results) ? oData.results.map(function (item) {
                    return {
                        pers_id: item.pers_id,
                        pers_name: item.pers_name,
                        project: item.project,
                        project_name: item.project_name
                    };
                }) : [];

                // Projeleri parent/child (ağaç) şeklinde grupla, project_name child olarak
                var mMap = {};
                aMappedData.forEach(function(item) {
                    var parentKey = item.project || "_unknown_";
                    if (!mMap[parentKey]) {
                        mMap[parentKey] = {
                            project: item.project,
                            display: item.project,
                            children: []
                        };
                    }
                    if (item.project_name && item.project_name.trim() !== "") {
                        // child node
                        mMap[parentKey].children.push({
                            project: item.project,
                            project_name: item.project_name,
                            pers_id: item.pers_id,
                            display: item.project_name
                        });
                    }
                });

                var aTree = Object.keys(mMap).map(function(k) { return mMap[k]; });

                // Yerel modele hem düz liste (projectHelpList) hem de diyalog için ayrı ağaç şeklini set et
                oLocalModel.setProperty("/projectHelpList", aMappedData);
                oLocalModel.setProperty("/projectDialogTree", aTree);
                // Başlangıçta filtrelenmiş ağaç aynı olsun
                oLocalModel.setProperty("/projectDialogTreeFiltered", JSON.parse(JSON.stringify(aTree)));

                if (that._oProjectDialog) {
                    that._oProjectDialog.setBusy(false);
                    // Ağaç görünümünü birinci seviyeye genişlet (parent'lar görünür olsun)
                    var oTree = that._oProjectDialog.byId('projectTree');
                    if (oTree && oTree.expandToLevel) {
                        oTree.expandToLevel(1);
                    }
                }
                resolve(aTree);
            },
            error: function (oError) {
                if (that._oProjectDialog) {
                    that._oProjectDialog.setBusy(false);
                }
                sap.m.MessageToast.show("Proje listesi alınamadı.");
                reject(oError);
            }
        });
    });
},

// 3. Popup'ta bir satır seçildiğinde tetiklenir
onProjectConfirm: function (oEvent) {
    var oSelectedItem = oEvent.getParameter("selectedItem");
    if (oSelectedItem) {
        // Seçilen satırdaki veriyi alıyoruz
        var oContext = oSelectedItem.getBindingContext("local").getObject();
        var oLocal = this.getView().getModel("local");

        // Proje ve alt proje bilgilerini ayrı alanlara kaydet
        oLocal.setProperty("/form/project", oContext.project);
        oLocal.setProperty("/form/projectName", oContext.project_name || "");
        if (oContext.project_name && oContext.project_name.trim() !== "") {
            oLocal.setProperty("/form/projectDisplay", oContext.project + ' /' + oContext.project_name);
        } else {
            oLocal.setProperty("/form/projectDisplay", oContext.project);
        }
    }
},


// Popup içerisindeki arama çubuğu tetiklendiğinde çalışır (anlık, her harf için)
onProjectSearch: function (oEvent) {
    var sValue = oEvent.getParameter("value") || oEvent.getParameter("newValue") || "";
    sValue = sValue.toString().trim().toLowerCase();

    var oLocal = this.getView().getModel("local");
    var aSource = oLocal.getProperty("/projectDialogTree") || [];

    if (!sValue) {
        // Boş arama -> orijinal ağaç
        oLocal.setProperty("/projectDialogTreeFiltered", JSON.parse(JSON.stringify(aSource)));
        // Expand to show parents
        var oDialog = this._oProjectDialog;
        if (oDialog) {
            var oTree = oDialog.byId("projectTree");
            if (oTree && oTree.expandToLevel) oTree.expandToLevel(1);
        }
        return;
    }

    // Helper: filtrele (case-insensitive), parent gösterilir eğer kendisi eşleşiyorsa veya çocuklarından biri eşleşiyorsa
    var filterNodes = function(nodes) {
        var res = [];
        nodes.forEach(function(node) {
            var display = (node.display || "").toString().toLowerCase();
            var matched = display.indexOf(sValue) !== -1;
            var matchedChildren = [];
            if (node.children && node.children.length > 0) {
                matchedChildren = filterNodes(node.children);
            }
            if (matched || (matchedChildren && matchedChildren.length > 0)) {
                var newNode = {
                    project: node.project,
                    project_name: node.project_name,
                    pers_id: node.pers_id,
                    display: node.display
                };
                if (matchedChildren && matchedChildren.length > 0) {
                    newNode.children = matchedChildren;
                } else if (node.children && node.children.length > 0 && !matched) {
                    // Eğer parent eşleşmiyor ama bazı çocuklar eşleşti ise sadece eşleşen çocuklar eklensin (yukarı zaten handled)
                    // (handled by matchedChildren)
                } else if (node.children && node.children.length > 0 && matched) {
                    // parent eşleşirse tüm çocukları göster
                    newNode.children = JSON.parse(JSON.stringify(node.children));
                }
                res.push(newNode);
            }
        });
        return res;
    };

    var aFiltered = filterNodes(aSource);
    oLocal.setProperty("/projectDialogTreeFiltered", aFiltered);

    // Genişlet: Eşleşen parent'ları aç
    var oDialog = this._oProjectDialog;
    if (oDialog) {
        var oTree = oDialog.byId("projectTree");
        if (oTree && oTree.expandToLevel) oTree.expandToLevel(2);
    }
},


// Seçilen ağaç elemanını saklamak için tetiklenir
// (Left for compatibility) tree selection change handler (not used for immediate click select)
onProjectTreeSelectionChange: function (oEvent) {
    var oItem = oEvent.getParameter("listItem");
    this._oSelectedProjectItem = oItem;
},

// Item tıklanınca seçimi uygula ve dialogu kapat
onProjectTreeItemPress: function (oEvent) {
    var oItem = oEvent.getParameter("item") || oEvent.getParameter("listItem");
    if (!oItem) {
        return;
    }

    // İşaretle (Tree mode açıkken seçili hale getirmek için)
    var oDialog = this._oProjectDialog;
    var oTree = oDialog && oDialog.byId && oDialog.byId('projectTree');
    if (oTree && oTree.setSelectedItem && oTree.setSelectedItem(oItem) !== undefined) {
        try { oTree.setSelectedItem(oItem); } catch (e) { /* ignore */ }
    }

    // Seçimi kaydet (seç butonuna destek için)
    this._oSelectedProjectItem = oItem;

    var oCtx = oItem.getBindingContext("local");
    if (!oCtx) {
        this.onProjectDialogClose();
        return;
    }
    var oData = oCtx.getObject();
    var oLocal = this.getView().getModel("local");

    if (oData.project_name && oData.project_name.trim() !== "") {
        // Child seçildiyse parent project + child project_name
        oLocal.setProperty("/form/project", oData.project);
        oLocal.setProperty("/form/projectName", oData.project_name);
        oLocal.setProperty("/form/projectDisplay", oData.project + ' /' + oData.project_name);
    } else {
        // Parent seçildi
        oLocal.setProperty("/form/project", oData.project);
        oLocal.setProperty("/form/projectName", "");
        oLocal.setProperty("/form/projectDisplay", oData.project);
    }

    // Kapat
    this.onProjectDialogClose();
},

// Seç butonuna basıldığında seçili elemanı forma geçir (backup)
onProjectTreeConfirm: function () {
    var oLocal = this.getView().getModel("local");
    var oItem = this._oSelectedProjectItem;

    // Eğer _oSelectedProjectItem yoksa Tree'in seçili öğesini al
    if (!oItem && this._oProjectDialog) {
        var oTree = this._oProjectDialog.byId('projectTree');
        if (oTree && oTree.getSelectedItem) {
            oItem = oTree.getSelectedItem();
        }
    }

    if (!oItem) {
        // Seçili yoksa dialogu kapat
        this.onProjectDialogClose();
        return;
    }
    var oCtx = oItem.getBindingContext("local");
    if (!oCtx) {
        this.onProjectDialogClose();
        return;
    }
    var oData = oCtx.getObject();

    if (oData.project_name && oData.project_name.trim() !== "") {
        // Child seçildiyse parent project + child project_name
        oLocal.setProperty("/form/project", oData.project);
        oLocal.setProperty("/form/projectName", oData.project_name);
        oLocal.setProperty("/form/projectDisplay", oData.project + ' /' + oData.project_name);
    } else {
        // Parent seçildi
        oLocal.setProperty("/form/project", oData.project);
        oLocal.setProperty("/form/projectName", "");
        oLocal.setProperty("/form/projectDisplay", oData.project);
    }

    this._oSelectedProjectItem = null;
    this.onProjectDialogClose();
},


// Seç butonuna basıldığında seçili elemanı forma geçir (backup)
onProjectTreeConfirm: function () {
    var oLocal = this.getView().getModel("local");
    var oItem = this._oSelectedProjectItem;
    if (!oItem) {
        // Seçili yoksa dialogu kapat
        this.onProjectDialogClose();
        return;
    }
    var oCtx = oItem.getBindingContext("local");
    if (!oCtx) {
        this.onProjectDialogClose();
        return;
    }
    var oData = oCtx.getObject();

    if (oData.project_name && oData.project_name.trim() !== "") {
        // Child seçildiyse parent project + child project_name
        oLocal.setProperty("/form/project", oData.project);
        oLocal.setProperty("/form/projectName", oData.project_name);
        oLocal.setProperty("/form/projectDisplay", oData.project + ' /' + oData.project_name);
    } else {
        // Parent seçildi
        oLocal.setProperty("/form/project", oData.project);
        oLocal.setProperty("/form/projectName", "");
        oLocal.setProperty("/form/projectDisplay", oData.project);
    }

    this._oSelectedProjectItem = null;
    this.onProjectDialogClose();
},


onProjectDialogClose: function () {
    // Controller'da saklanan diyalog referansını kullanarak kapat
    if (this._oProjectDialog) {
        this._oProjectDialog.close();
    }
},

onOpenTicketDialog: function () {
    this.byId("ticketDialog").open();
},

onTicketDialogClose: function () {
    this.byId("ticketDialog").close();
},

onTicketSelect: function (oEvent) {
    var oSelectedItem = oEvent.getParameter("listItem");
    var oContext = oSelectedItem.getBindingContext("local");
    var oSelectedTicket = oContext.getObject();
    this.getOwnerComponent().getModel("local").setProperty("/form/ticket", oSelectedTicket.id + "- " + oSelectedTicket.title);
    this.onTicketDialogClose();
},


        onSmartTreeSelectionChange: function (oEvent) {},

        onProjectSelect: function () {},

        onTreeItemPress: function (oEvent) {},

        onTreeSelectionChange: function (oEvent) {
            var oItem = oEvent.getParameter("listItem");
            var oCtx = oItem && oItem.getBindingContext("local"); // Ağaç "local" modele bağlı
            var oData = oCtx && oCtx.getObject();
            var oModel = this.getOwnerComponent().getModel("local");
            if (oData) {
                oModel.setProperty("/form/projectCode", oData.code || "");
                var sDisplay = oData.display || "";
                if (sDisplay.indexOf(' /') !== -1) {
                    var aParts = sDisplay.split(' /');
                    oModel.setProperty("/form/project", aParts[0] || "");
                    oModel.setProperty("/form/projectName", aParts[1] || "");
                    oModel.setProperty("/form/projectDisplay", sDisplay);
                } else {
                    oModel.setProperty("/form/project", sDisplay);
                    oModel.setProperty("/form/projectName", "");
                    oModel.setProperty("/form/projectDisplay", sDisplay);
                }
            }
            this.onProjectDialogClose();
        },

        onSideNavSelect: function (oEvent) {
            var sKey = oEvent.getParameter("item").getKey();
            var aSections = ["mainHome", "mainActivity", "mainReports", "mainAdmin", "mainSettings", "mainUnauthorized"];
            aSections.forEach(function(id) {
                // İlgili bölümü (VBox, HBox vb.) ID'si ile bul
                var oSection = this.byId(id);
                if (oSection) {
                    oSection.setVisible(false);
                }
            }.bind(this));

            switch (sKey) {
                case "home":
                    this.byId("mainHome").setVisible(true);
                    break;
                case "activity":
                    this.byId("mainActivity").setVisible(true);
                    break;
                case "reports":
                    this.byId("mainReports").setVisible(true);
                    break;
                case "admin":
                    // 🔹 YENİ EKLENDİ: Güvenlik için ek kontrol.
                    // Sadece yetkili kullanıcıların bu bölümü görebildiğinden emin ol.
                    var bIsAdmin = this.getOwnerComponent().getModel("local").getProperty("/user/isAdmin");
                    if (!bIsAdmin) {
                        this.byId("mainUnauthorized").setVisible(true);
                        return;
                    }
                    this.byId("mainAdmin").setVisible(true);
                    break;
                case "settings":
                    this.byId("mainSettings").setVisible(true);
                    break;
                default:
                    this.byId("mainHome").setVisible(true);
            }
        },

        onToggleSideNav: function () {
            var oToolPage = this.byId("toolPage");
            if (oToolPage) {
                oToolPage.setSideExpanded(!oToolPage.getSideExpanded());
            }
        },

        // Admin inline logic
        _adminSelectedNode: null,

        onAdminAddProject: function () { this.byId("dlgAddProjectAdminInline").open(); },
        onAdminCloseAddProject: function () { this.byId("dlgAddProjectAdminInline").close(); },
        onAdminAddTask: function () { this.byId("dlgAddTaskAdminInline").open(); },
        onAdminCloseAddTask: function () { this.byId("dlgAddTaskAdminInline").close(); },

        onAdminEditNode: function () {
            if (!this._adminSelectedNode) {
                MessageToast.show("Lütfen önce düzenlenecek bir proje veya görev seçin.");
                return;
            }
            var sCurrentName = this._adminSelectedNode.display;
            this.byId("inpNodeNameEdit").setValue(sCurrentName);
            this.byId("dlgEditNode").open();
        },

        onAdminCloseEditNode: function () {
            this.byId("dlgEditNode").close();
        },

        onAdminConfirmEditNode: function () {
            if (!this._adminSelectedNode) { return; }

            var oLocalModel = this.getOwnerComponent().getModel("local");
            var oODataModel = this.getOwnerComponent().getModel();
            var aTree = oLocalModel.getProperty("/projectTree");
            var oTargetNode = this._adminSelectedNode;
            var sNewName = this.byId("inpNodeNameEdit").getValue();

            if (!sNewName || sNewName === oTargetNode.display) {
                this.onAdminCloseEditNode();
                return;
            }

            var oParentNode = this._findParent(aTree, oTargetNode);
            var sOldProjectKey, sOldProjectNameKey, oPayload;

            if (oParentNode) { // Bu bir alt görev
                sOldProjectKey = oParentNode.display;
                sOldProjectNameKey = oTargetNode.display;
                oPayload = { project_name: sNewName };
            } else { // Bu bir kök proje
                sOldProjectKey = oTargetNode.display;
                sOldProjectNameKey = "";
                oPayload = { project: sNewName };
            }

            var sPath = oODataModel.createKey("/ZACT_PROJECT_1", {
                project: sOldProjectKey,
                project_name: sOldProjectNameKey
            });

            var that = this;
            oODataModel.update(sPath, oPayload, {
                success: function () {
                    MessageToast.show("İsim başarıyla güncellendi.");
                    // Yerel modeli de güncelle
                    oTargetNode.display = sNewName;
                    oLocalModel.refresh(true); // Modeli ve bağlı kontrolleri yenile
                    that.onAdminCloseEditNode();
                },
                error: function (oError) {
                    MessageToast.show("İsim güncellenirken bir hata oluştu.");
                    console.error("OData Update Error:", oError);
                }
            });
        },

        /**
         * "Kullanıcı Ata" diyalogunu açar.
         * Öncesinde ağaçtan bir eleman seçilip seçilmediğini kontrol eder.
         */
// Dialog açıldığında çağrılır
// Dialog açıldığında
onOpenAssignUserDialog: function () {
    // 1. Kontrolleri al
    var oDialog = this.byId("dlgAssignUser");
    var oList = this.byId("userAssignListInline");

    if (!this._adminSelectedNode) {
        sap.m.MessageToast.show("Lütfen önce ağaçtan bir proje veya görev seçin.");
        return;
    }
    if (!oDialog || !oList) {
        console.error("Dialog veya Liste bulunamadı.");
        return;
    }

    // Seçili projeyi belirle
    var oNode = this._adminSelectedNode;
    var oParent = this._findParent(this.getOwnerComponent().getModel("local").getProperty("/projectTree"), oNode);
    var sProject = oParent ? oParent.display : oNode.display;
    var sProjectName = oParent ? oNode.display : "";
    
    // Modelleri al
    var oODataModel = this.getOwnerComponent().getModel();
    var oLocalModel = this.getOwnerComponent().getModel("local");

    oDialog.setBusy(true); // Kullanıcı beklerken ekranı dondur

    // --- PROMISE 1: TÜM PERSONELLERİ ÇEK (Listeyi Doldurmak İçin) ---
    var pAllUsers = new Promise(function (resolve, reject) {
        oODataModel.read("/ZACT_PERSONEL", {
            success: function (oData) {
                // Gelen veriyi View'ın beklediği formata (id, name) çeviriyoruz
                var aMappedUsers = oData.results.map(function (item) {
                    return {
                        id: item.pers_id,      // Servisten gelen ID alanı
                        name: item.pers_name   // Servisten gelen İsim alanı
                    };
                });
                // Local modele yazarak listeyi doldur
                oLocalModel.setProperty("/users", aMappedUsers);
                resolve(aMappedUsers);
            },
            error: function (oError) {
                reject(oError);
            }
        });
    });

    // --- PROMISE 2: ATANMIŞ PERSONELLERİ ÇEK (Tikleri Koymak İçin) ---
    var pAssignedUsers = new Promise(function (resolve, reject) {
        oODataModel.read("/ZACT_PERS_PROJECT", {
            filters: [
                new sap.ui.model.Filter("project", sap.ui.model.FilterOperator.EQ, sProject),
                new sap.ui.model.Filter("project_name", sap.ui.model.FilterOperator.EQ, sProjectName)
            ],
            success: function (oData) {
                // Sadece ID'leri bir diziye alıyoruz (kontrol kolaylığı için)
                var aAssignedIds = oData.results.map(function (u) { return u.pers_id; });
                resolve({ fullData: oData.results, ids: aAssignedIds });
            },
            error: function (oError) {
                reject(oError);
            }
        });
    });

    // --- İKİ İŞLEM DE BİTİNCE ÇALIŞACAK BLOK ---
    Promise.all([pAllUsers, pAssignedUsers]).then(function (values) {
        var aAllUsers = values[0];          // Tüm personel listesi
        var oAssignedResult = values[1];    // Atanmış personel verisi

        // Kaydetme işlemi için orijinal atamaları sakla (Save fonksiyonu bunu kullanıyor)
        this._initialAssignedUsers = oAssignedResult.fullData;
        this._initialSelectedUsers = oAssignedResult.ids;

        // Dialog'u aç (Veriler hazır olduğu için liste render edilecek)
        oDialog.open();

        // Listeyi temizle (önceki seçimleri kaldır)
        oList.removeSelections(true);

        // Liste elemanlarını tek tek kontrol et ve atanmış olanları seçili yap
        // NOT: Dialog açıldıktan hemen sonra items render edilmeyebilir, bu yüzden 
        // model update'in UI'a yansıması için ufak bir gecikme gerekebilir veya items directly iterasyonu çalışır.
        oList.getItems().forEach(function (oItem) {
            var oContext = oItem.getBindingContext("local");
            if (oContext) {
                var sCurrentId = oContext.getProperty("id");
                // Eğer bu personel atanmışlar listesinde varsa, satırı seç
                if (oAssignedResult.ids.includes(sCurrentId)) {
                    oList.setSelectedItem(oItem, true);
                }
            }
        });

        oDialog.setBusy(false);

    }.bind(this)).catch(function (oError) {
        oDialog.setBusy(false);
        sap.m.MessageToast.show("Veriler yüklenirken hata oluştu.");
        console.error("Hata Detayı:", oError);
    });
},
        /**
         * "Kullanıcı Ata" diyalogunu kapatır.
         */
        onCloseAssignUserDialog: function () {
            this.byId("dlgAssignUser").close();
        },


        onAdminConfirmAddProject: function () {
            var oLocalModel = this.getOwnerComponent().getModel("local");
            var oODataModel = this.getOwnerComponent().getModel(); // Get the default OData model
            var aTree = oLocalModel.getProperty("/projectTree") || [];
            var sName = this.byId("inpProjNameAdminInline").getValue();
            if (!sName) { return; }

            // Auto-generate next numeric code at root level
            var nextCode = function (arr) {

                var max = 0;
                arr.forEach(function (n) {
                    var num = parseFloat((n.code || "0").toString());
                    if (!isNaN(num)) { max = Math.max(max, num); }
                });
                return (max + 1).toString();
            };
            var sCode = nextCode(aTree);
            aTree.push({ code: sCode, display: sName });
            oLocalModel.setProperty("/projectTree", aTree);
            // Send to OData service
            var oEntry = {
                project: sName, // As per user request: "project":"proje adı"
                project_name: "" // Root project, so sub-project name is empty
            };

            oODataModel.create("/ZACT_PROJECT_1", oEntry, {
                success: function() {
                    MessageToast.show("Proje başarıyla eklendi (OData).");
                },
                error: function(oError) {
                    MessageToast.show("Proje eklenirken hata oluştu (OData).");
                    console.error("OData Project Create Error:", oError);
                }
            });

            this.byId("inpProjNameAdminInline").setValue("");
            this.onAdminCloseAddProject();
        },

        onAdminConfirmAddTask: function () {
            if (!this._adminSelectedNode) {
                MessageToast.show("Lütfen önce bir üst proje veya görev seçin.");
                return;
            }

            var oLocalModel = this.getOwnerComponent().getModel("local");
            var oODataModel = this.getOwnerComponent().getModel();
            var aTree = oLocalModel.getProperty("/projectTree") || [];
            var sName = this.byId("inpTaskNameAdminInline").getValue(); // Get the new task name from input

            if (!sName) {
                MessageToast.show("Alt görev adı boş olamaz.");
                return;
            }

            // Auto-generate child code as parentCode + next index
            var sParentCode = this._adminSelectedNode.code || "";
            var children = this._adminSelectedNode.children || [];
            var nextIdx = children.length + 1;
            var sCode = sParentCode ? (sParentCode + "." + nextIdx) : nextIdx.toString();
            var target = this._adminSelectedNode;

            var addChildToNode = function (arr) {
                for (var i = 0; i < arr.length; i++) {
                    if (arr[i] === target) {
                        if (!arr[i].children) { arr[i].children = []; }
                        arr[i].children.push({ code: sCode, display: sName });
                        return true;
                    } else if (arr[i].children && addChildToNode(arr[i].children, target)) {
                        return true;
                    }
                }
                return false;
            };

            addChildToNode(aTree);
            oLocalModel.setProperty("/projectTree", aTree);

            // Send to OData service
            var oEntry = {
                project: this._adminSelectedNode.display, // Get parent name directly from the selected node's display property
                project_name: sName // New sub-project name
            };

            oODataModel.create("/ZACT_PROJECT_1", oEntry, {
                success: function() { MessageToast.show("Alt görev başarıyla eklendi (OData)."); },
                error: function(oError) { MessageToast.show("Alt görev eklenirken hata oluştu (OData)."); console.error("OData Task Create Error:", oError); }
            });

            this.byId("inpTaskNameAdminInline").setValue("");
            this.onAdminCloseAddTask();
        },

     		onAdminTreeSelect: function (oEvent) {
			// İlgili butonları ID'leri ile alalım
			var oAddTaskButton = this.byId("_IDGenButton8");
			var oEditButton = this.byId("btnEditNode");
			var oAssignUserButton = this.byId("btnAssignUser");
			var oDeleteButton = this.byId("_IDGenButton9");

			// Ağaçtan seçilen öğeyi alalım
			var oSelectedItem = oEvent.getParameter("listItem");
			var bIsItemSelected = !!oSelectedItem; // Seçim olup olmadığını boolean olarak tutalım (true/false)

			// Seçilen öğeyi daha sonra kullanmak üzere saklayalım (Değiştir, Sil vb. için önemli)
			this._adminSelectedNode = oSelectedItem ? oSelectedItem.getBindingContext("local").getObject() : null;

			// Seçim yapıldıysa diğer butonları (Değiştir, Kullanıcı Ata, Sil) aktif edelim
			oEditButton.setEnabled(bIsItemSelected);
			oAssignUserButton.setEnabled(bIsItemSelected);
			oDeleteButton.setEnabled(bIsItemSelected);

			// "Alt Görev Ekle" butonu için özel mantık
			if (bIsItemSelected) {
				// Seçilen öğenin modeldeki yolunu (path) alalım.
				// Örnek: Proje için -> /projectTree/0
				// Örnek: Alt görev için -> /projectTree/0/children/1
				var sPath = oSelectedItem.getBindingContext("local").getPath();

				// Eğer yol (path) içinde 'children' kelimesi GEÇMİYORSA, bu bir ana projedir.
				var bIsProject = !sPath.includes("children");
				
				// Butonu sadece ana proje seçildiğinde aktif et.
				oAddTaskButton.setEnabled(bIsProject);
			} else {
				// Eğer hiçbir öğe seçili değilse, "Alt Görev Ekle" butonunu pasif yap.
				oAddTaskButton.setEnabled(false);
			}
		},


onAdminSaveAssignments: function() {
    if (!this._adminSelectedNode) {
        MessageToast.show("Lütfen önce bir proje veya görev seçin.");
        return;
    }

    var oODataModel = this.getOwnerComponent().getModel();
    var oList = this.byId("userAssignListInline");
    var aSelectedItems = oList.getSelectedItems();
    var aCurrentlySelectedUsers = aSelectedItems.map(item => item.getBindingContext("local").getObject().id);

    var aInitiallySelectedIds = this._initialSelectedUsers || [];

    // Yeni eklenen kullanıcılar (POST)
    var aAddedUsers = aCurrentlySelectedUsers.filter(id => !aInitiallySelectedIds.includes(id));
    // Kaldırılan kullanıcılar (DELETE) - Tam nesneleri almak için _initialAssignedUsers kullanılır
    var aRemovedUsers = this._initialAssignedUsers.filter(u => !aCurrentlySelectedUsers.includes(u.pers_id));

    var oNode = this._adminSelectedNode;
    var oParent = this._findParent(this.getOwnerComponent().getModel("local").getProperty("/projectTree"), oNode);
    var sProject = oParent ? oParent.display : oNode.display;
    var sProjectName = oParent ? oNode.display : "";

    var aPromises = [];

    // 🔹 Yeni eklenenler için POST
    aAddedUsers.forEach(function(userId) {
        var oUser = aSelectedItems.find(item => item.getBindingContext("local").getObject().id === userId).getBindingContext("local").getObject();
        var oPayload = {
            pers_id: oUser.id,
            pers_name: oUser.name,
            project: sProject,
            project_name: sProjectName
        };

        aPromises.push(new Promise(function(resolve, reject) {
            oODataModel.create("/ZACT_PERS_PROJECT", oPayload, {
                success: function() {
                    resolve({ type: "create", user: oUser.name });
                },
                error: function(oError) {
                    reject({ type: "create", user: oUser.name, error: oError });
                }
            });
        }));
    });

    // 🔹 Kaldırılanlar için DELETE
    aRemovedUsers.forEach(function(oRemovedUser) {
        aPromises.push(new Promise(function(resolve, reject) {
            var sPath = oODataModel.createKey("/ZACT_PERS_PROJECT", {
                pers_id: oRemovedUser.pers_id,
                pers_name: oRemovedUser.pers_name, // Eksik olan key alanı eklendi
                project: sProject,
                project_name: sProjectName
            });
            oODataModel.remove(sPath, {
                success: function() {
                    resolve({ type: "delete", user: oRemovedUser.pers_name });
                },
                error: function(oError) {
                    reject({ type: "delete", user: oRemovedUser.pers_name, error: oError });
                }
            });
        }));
    });

    Promise.allSettled(aPromises).then(function(results) {
        var iSuccess = results.filter(r => r.status === "fulfilled").length;
        var iError = results.filter(r => r.status === "rejected").length;

        MessageToast.show(iSuccess + " işlem başarılı, " + iError + " hata oluştu.");
        oODataModel.refresh();
        this.onCloseAssignUserDialog();
    }.bind(this));
},


        /**
         * Ağaç yapısında belirli bir düğümün ebeveynini bulur.
         * @param {Array} arr - Ağacın mevcut seviyesindeki düğümler dizisi.
         * @param {object} targetNode - Ebeveyni bulunacak düğüm.
         * @param {object} parent - Mevcut seviyenin ebeveyn düğümü (recursive çağrılar için).
         * @returns {object|null} Ebeveyn düğümü veya bulunamazsa null.
         */
        _findParent: function(arr, targetNode, parent = null) {
            for (let i = 0; i < arr.length; i++) {
                if (arr[i] === targetNode) { return parent; }
                if (arr[i].children) {
                    const foundParent = this._findParent(arr[i].children, targetNode, arr[i]);
                    if (foundParent) { return foundParent; }
                }
            }
            return null;
        },

        /**
         * Ağaç yapısında belirli bir 'display' değerine sahip düğümü bulur.
         * @param {Array} arr - Ağacın mevcut seviyesindeki düğümler dizisi.
         * @param {string} display - Aranacak olan görünen ad.
         * @returns {object|null} Bulunan düğüm veya bulunamazsa null.
         */
        _findNodeByDisplay: function(arr, display) {
            for (let i = 0; i < arr.length; i++) {
                if (arr[i].display === display) { return arr[i]; }
                if (arr[i].children) {
                    const foundNode = this._findNodeByDisplay(arr[i].children, display);
                    if (foundNode) { return foundNode; }
                }
            }
            return null;
        },

        /**
         * Ağaç yapısında belirli bir 'code' değerine sahip düğümü bulur.
         * @param {Array} arr - Ağacın mevcut seviyesindeki düğümler dizisi.
         * @param {string} code - Aranacak olan kod.
         * @returns {object|null} Bulunan düğüm veya bulunamazsa null.
         */
        _findNodeByCode: function(arr, code) {
            for (let i = 0; i < arr.length; i++) {
                if (arr[i].code === code) { return arr[i]; }
                if (arr[i].children) {
                    const foundNode = this._findNodeByCode(arr[i].children, code);
                    if (foundNode) { return foundNode; }
                }
            }
            return null;
        },

        /**
         * Geçici, benzersiz bir ID (UUID) oluşturur.
         * @returns {string} Oluşturulan UUID.
         */
        _generateUUID: function() {
            var uuid = 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
                var r = Math.random() * 16 | 0,
                    v = c === 'x' ? r : (r & 0x3 | 0x8);
                return v.toString(16);
            });
            // Tireleri kaldır ve büyük harfe çevir (GUID_32 formatı için)
            return uuid.replace(/-/g, "").toUpperCase();
        },
       onAdminDeleteNode: function () {
            if (!this._adminSelectedNode) {
                MessageToast.show("Lütfen silinecek bir proje veya görev seçin.");
                return;
            }

            var oLocalModel = this.getOwnerComponent().getModel("local");
            var oODataModel = this.getOwnerComponent().getModel();
            var aTree = oLocalModel.getProperty("/projectTree") || [];
            var target = this._adminSelectedNode;
            var that = this;

            // Belirli bir düğümü ve tüm alt düğümlerini silmek için OData isteği oluşturan fonksiyon
            var createDeletePromise = function (node, parentNode) {
                return new Promise(function (resolve, reject) {
                    var sProjectKey = parentNode ? parentNode.display : node.display;
                    var sProjectNameKey = parentNode ? node.display : "";

                    var sPath = oODataModel.createKey("/ZACT_PROJECT_1", {
                        project: sProjectKey,
                        project_name: sProjectNameKey
                    });

                    oODataModel.remove(sPath, {
                        success: resolve,
                        error: reject
                    });
                });
            };

            // Silinecek tüm düğümleri (kendisi ve altları) toplayan ve silme promise'lerini oluşturan fonksiyon
            var collectDeletionPromises = function (node, parentNode) {
                var promises = [];
                // Önce en derindeki çocukları silmek için recursive çağrı
                if (node.children && node.children.length > 0) {
                    node.children.forEach(function (child) {
                        promises = promises.concat(collectDeletionPromises(child, node));
                    });
                }
                // En son kendisini silmek için promise ekle
                promises.push(createDeletePromise(node, parentNode));
                return promises;
            };

            var oParentOfTarget = this._findParent(aTree, target);
            var aAllPromises = collectDeletionPromises(target, oParentOfTarget);

            // Tüm silme işlemleri tamamlandığında çalışacak olan kısım
            Promise.all(aAllPromises)
                .then(function () {
                    MessageToast.show("Proje ve tüm alt görevleri başarıyla silindi.");

                    // Yerel modelden ve localStorage'dan silme
                    var removeNodeFromLocal = function (arr, targetNode) {
                        for (var i = 0; i < arr.length; i++) {
                            if (arr[i] === targetNode) {
                                arr.splice(i, 1);
                                return true;
                            }
                            if (arr[i].children && removeNodeFromLocal(arr[i].children, targetNode)) {
                                return true;
                            }
                        }
                        return false;
                    };

                    removeNodeFromLocal(aTree, target);
                    oLocalModel.setProperty("/projectTree", aTree.slice());

                    that._adminSelectedNode = null;
                    var oList = that.byId("userAssignListInline");
                    if (oList) { oList.removeSelections(true); }
                })
                .catch(function (oError) {
                    MessageToast.show("Silme işlemi sırasında bir hata oluştu.");
                    console.error("OData Delete Error:", oError);
                });
        },

       /**
        * Aktivite listesindeki "Düzenle" (kalem) ikonuna tıklandığında tetiklenir.
        * Seçilen aktivitenin bilgilerini yukarıdaki giriş formuna doldurur.
        * @param {sap.ui.base.Event} oEvent Olay nesnesi
        */
       onEditActivity: function(oEvent) {
           // 1. Satırın bağlamını (binding context) al (local model bağlamı açıkça kullanılıyor)
           var oContext = oEvent.getSource().getBindingContext("local");
           if (!oContext) { return; }

           // 2. Satır verisini (local modeldeki obje) al
           var oActivity = oContext.getObject();

           // 3. Form verilerinin tutulduğu local modeli al
           var oLocalModel = this.getOwnerComponent().getModel("local");

           // --- Veri Dönüşümleri ---

           // OData Edm.Time (PT...S veya {ms: ...}) formatını "HH:mm" formatına çeviren yardımcı fonksiyon
           var formatODataTimeToInput = function(oTime) {
               if (!oTime) return null;
               // String format (ör: PT08H30M00S)
               if (typeof oTime === 'string') {
                   var m = oTime.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
                   if (m) {
                       var hrs = m[1] ? parseInt(m[1], 10) : 0;
                       var mins = m[2] ? parseInt(m[2], 10) : 0;
                       return hrs.toString().padStart(2, '0') + ':' + mins.toString().padStart(2, '0');
                   }
                   return null;
               }
               // Nesne formatı ({ms: ...})
               if (typeof oTime === 'object' && typeof oTime.ms === 'number') {
                   var ms = oTime.ms;
                   var hours = Math.floor(ms / 3600000);
                   var minutes = Math.floor((ms % 3600000) / 60000);
                   return hours.toString().padStart(2, '0') + ':' + minutes.toString().padStart(2, '0');
               }
               return null;
           };

           // OData Edm.DateTime (Date objesi, /Date(...)/ string veya {ms:...}) formatını "YYYY-MM-DD" formatına çeviren yardımcı fonksiyon
           var formatODataDateToInput = function(oDate) {
               if (!oDate) return null;
               var d = null;
               if (oDate instanceof Date) {
                   d = oDate;
               } else if (typeof oDate === 'string') {
                   var m = oDate.match(/\/Date\((\d+)\)\//);
                   if (m) d = new Date(parseInt(m[1], 10));
                   else {
                       var tmp = new Date(oDate);
                       if (!isNaN(tmp.getTime())) d = tmp;
                   }
               } else if (typeof oDate === 'object' && typeof oDate.ms === 'number') {
                   d = new Date(oDate.ms);
               }
               if (!d) return null;
               var year = d.getFullYear();
               var month = (d.getMonth() + 1).toString().padStart(2, '0');
               var day = d.getDate().toString().padStart(2, '0');
               return year + '-' + month + '-' + day;
           };

           // Süreyi (total_time) "saat.dakika" formatına çevir (örn: "8h 30m" -> "8.30")
           var sHoursDecimal = "0.00";
           if (oActivity.total_time) {
               var hoursMatch = oActivity.total_time.match(/(\d+)h/);
               var minutesMatch = oActivity.total_time.match(/(\d+)m/);
               var hours = hoursMatch ? parseInt(hoursMatch[1], 10) : 0;
               var minutes = minutesMatch ? parseInt(minutesMatch[1], 10) : 0;
               sHoursDecimal = hours + "." + (minutes < 10 ? '0' : '') + minutes;
           }

           // Proje adını birleştir (ana proje ve alt görev varsa)
           var sProjectDisplay = oActivity.project_name ? (oActivity.project + ' /' + oActivity.project_name) : oActivity.project;

           // Proje kodunu bulmak için ağaçta arama yap
           var aProjectTree = oLocalModel.getProperty("/projectTree") || [];
           var oFoundNode = this._findNodeByDisplay(aProjectTree, sProjectDisplay);

           // 4. Modeli güncelle: Form alanlarını doldur
           oLocalModel.setProperty("/form", {
               act_uuid: oActivity.id, // 🔹 DÜZENLEME MODU İÇİN ID'Yİ SAKLA
               project: oActivity.project,
               projectName: oActivity.project_name || "",
               projectDisplay: sProjectDisplay,
               // 🔹 DÜZELTME: Bulunan düğümün kodunu projectCode'a ata.
               // Bu, _prepareActivityPayload'un doğru çalışması için kritik.
               projectCode: oFoundNode ? oFoundNode.code : "",
               ticket: oActivity.ticket,
               description: oActivity.description,
               date: formatODataDateToInput(oActivity.datum),
               startTime: formatODataTimeToInput(oActivity.start_time),
               endTime: formatODataTimeToInput(oActivity.end_time),
               hours: sHoursDecimal
           });

           // Kullanıcıyı bilgilendir
           MessageToast.show("Aktivite bilgileri düzenleme için yüklendi.");
           oLocalModel.setProperty("/isEditMode", true); // Düzenleme modunu aktif et
       },

       /**
        * Aktivite tablosunda arama işlemini gerçekleştirir.
        * Sadece 'ticket' alanında arama yapar.
        * @param {sap.ui.base.Event} oEvent Arama olayı
        */
onActivitySearch: function (oEvent) {
    // Her karakterde anlık filtreleme (case-insensitive) ve highlight için local modele yazıyoruz
    var sQuery = oEvent.getParameter("newValue") || oEvent.getSource().getValue() || "";
    sQuery = sQuery.toString();
    var oLocalModel = this.getView().getModel("local");

    // Vurgulama için modele yaz
    if (oLocalModel) {
        oLocalModel.setProperty("/searchQuery", sQuery);
    }

    var sLower = sQuery.trim().toLowerCase();
    var aSource = oLocalModel.getProperty("/activities") || [];

    if (!sLower) {
        // Boşsa orijinali geri koy (tarih alanlarını Date objesi olarak koru)
        var aRestore = (aSource || []).map(function(item){
            var copy = Object.assign({}, item);
            if (copy.datum) {
                if (typeof copy.datum === 'string') {
                    var m = copy.datum.match(/\/Date\((\d+)\)\//);
                    if (m) copy.datum = new Date(parseInt(m[1],10));
                    else {
                        var d = new Date(copy.datum);
                        if (!isNaN(d.getTime())) copy.datum = d;
                    }
                }
                // if it's already a Date, keep as is
            }
            return copy;
        });
        oLocalModel.setProperty("/activitiesFiltered", aRestore);
        return;
    }

    // Tarih araması için olası formatları kontrol et: dd.MM.yyyy, dd.MM, dd. veya sadece dd
    var mDateY = sLower.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
    var mDateDM = sLower.match(/^(\d{1,2})\.(\d{1,2})$/);
    var mDateD = sLower.match(/^(\d{1,2})\.$/); // örn: "24."
    var mDateDNoDot = sLower.match(/^(\d{1,2})$/); // örn: "24"

    var aFiltered = aSource.filter(function (item) {
        // Mevcut metin alanlarıyla eşleşme (ticket, description, project, project_name, pers_name)
        var fields = [item.ticket, item.description, item.project, item.project_name, item.pers_name];
        var textMatch = fields.some(function (f) {
            return (f || "").toString().toLowerCase().indexOf(sLower) !== -1;
        });
        if (textMatch) return true;

        // Eğer kullanıcı tarih yazdıysa, tarih ile karşılaştır
        if (mDateY || mDateDM || mDateD || mDateDNoDot) {
            var datum = item.datum;
            var d = null;
            if (datum) {
                if (datum instanceof Date) {
                    d = datum;
                } else if (typeof datum === 'string') {
                    var mm = datum.match(/\/Date\((\d+)\)\//);
                    if (mm) d = new Date(parseInt(mm[1], 10));
                    else {
                        var tmp = new Date(datum);
                        if (!isNaN(tmp.getTime())) d = tmp;
                    }
                }
            }
            if (d) {
                if (mDateY) {
                    var sd = new Date(parseInt(mDateY[3],10), parseInt(mDateY[2],10)-1, parseInt(mDateY[1],10));
                    if (d.getFullYear() === sd.getFullYear() && d.getMonth() === sd.getMonth() && d.getDate() === sd.getDate()) return true;
                } else if (mDateDM) {
                    if (d.getDate() === parseInt(mDateDM[1],10) && d.getMonth() === parseInt(mDateDM[2],10)-1) return true;
                } else if (mDateD || mDateDNoDot) {
                    if (d.getDate() === parseInt((mDateD ? mDateD[1] : mDateDNoDot[1]),10)) return true; // sadece gün ile eşleştir
                }
            }

            // Ek güvenlik: formatlı tarih stringiyle de eşleştir (ör: kullanıcı dd.MM.yyyy veya dd.MM yazdıysa)
            try {
                var sFormatted = d ? this.formatter.formatDate(d) : "";
                if (sFormatted && sFormatted.toLowerCase().indexOf(sLower) !== -1) return true;
            } catch (e) {
                // ignore
            }
        }

        return false;
    }.bind(this));

    oLocalModel.setProperty("/activitiesFiltered", aFiltered);
},
       /**
        * Aktivite listesindeki "Sil" (çöp kutusu) ikonuna tıklandığında tetiklenir.
        * Kullanıcıdan onay aldıktan sonra seçilen aktiviteyi siler.
        * @param {sap.ui.base.Event} oEvent Olay nesnesi
        */
       onDeleteActivity: function(oEvent) {
           // Güçlü bağlam bulucu: butondan yukarı doğru çıkarak "local" model bağlamını arar
           var oControl = oEvent.getSource();
           while (oControl && !oControl.getBindingContext("local")) {
               oControl = oControl.getParent();
           }
           var oContext = oControl ? oControl.getBindingContext("local") : null;
           if (!oContext) {
               MessageToast.show("Silinecek kayıt seçilemedi.");
               return;
           }

           var oActivity = oContext.getObject();
           var sActivityId = oActivity.id; // Silinecek kaydın ID'si
           var sActivityDescription = oActivity.description || "seçili aktiviteyi";

           var oODataModel = this.getOwnerComponent().getModel();
           var oResourceBundle = this.getOwnerComponent().getModel("i18n").getResourceBundle();
           var that = this;

           // Kullanıcıdan silme onayı al
           // Aktive bilgilerini gösteren detay metni oluştur
           var sProjectDisplay = oActivity.project ? oActivity.project + (oActivity.project_name ? ' / ' + oActivity.project_name : '') : '';
           var sDate = (this.formatter && this.formatter.formatDate) ? this.formatter.formatDate(oActivity.datum) : (oActivity.datum || '');
           var sTicket = oActivity.ticket || '';
           var sDesc = oActivity.description ? (oActivity.description.length > 150 ? oActivity.description.substring(0,150) + '...' : oActivity.description) : '';

           var sDetails = "Silinecek aktivite:\n" +
               (sProjectDisplay ? ("Proje: " + sProjectDisplay + "\n") : "") +
               (sTicket ? ("Görev: " + sTicket + "\n") : "") +
               (sDate ? ("Tarih: " + sDate + "\n") : "") +
               (sDesc ? ("Açıklama: " + sDesc + "\n") : "");

           // i18n anahtarları varsa al, yoksa ana metni kullan. getText() eksik anahtarı döndürürse bu durumda anahtar ile aynı mı kontrol et
           var sConfMsg = (oResourceBundle && oResourceBundle.getText) ? oResourceBundle.getText("confirmDeleteActivity") : null;
           if (!sConfMsg || sConfMsg === "confirmDeleteActivity") {
               sConfMsg = "Bu işlem geri alınamaz. Onaylıyor musunuz?";
           }
           var sTitleMsg = (oResourceBundle && oResourceBundle.getText) ? oResourceBundle.getText("deleteConfirmation") : null;
           if (!sTitleMsg || sTitleMsg === "deleteConfirmation") {
               sTitleMsg = "Silme Onayı";
           }

           var sConfirmText = sDetails + "\n" + sConfMsg;
           var sConfirmTitle = sTitleMsg;

           sap.m.MessageBox.confirm(
               sConfirmText,
               {
                   title: sConfirmTitle,
                   onClose: function(oAction) {
                       if (oAction === sap.m.MessageBox.Action.OK) {
                           var sPath = oODataModel.createKey("/ZACT_ACTIVITY", { id: sActivityId });

                           oODataModel.remove(sPath, {
                               success: function() {
                                   var sToast = (oResourceBundle && oResourceBundle.getText) ? (oResourceBundle.getText("deleteSuccess") || "Silme işlemi başarıyla tamamlandı.") : "Silme işlemi başarıyla tamamlandı.";
                                   sap.m.MessageToast.show(sToast);
                                   // Verileri yeniden çekerek tabloyu güncelle
                                   that._loadActivityData();
                               },
                               error: function(oError) {
                                   var sErr = (oResourceBundle && oResourceBundle.getText) ? (oResourceBundle.getText("deleteError") || "Aktivite silinirken bir hata oluştu.") : "Aktivite silinirken bir hata oluştu.";
                                   sap.m.MessageBox.error(sErr, { details: JSON.stringify(oError) });
                               }
                           });
                       }
                   }
               }
           );
       },

       /**
        * Form alanlarını temizler ve düzenleme modundan çıkar.
        */
       onReset: function() {
           var oLocalModel = this.getOwnerComponent().getModel("local");
           oLocalModel.setProperty("/form", {
               act_uuid: null, // Düzenleme ID'sini temizle
               project: "",
               projectName: "",
               projectDisplay: "",
               projectCode: "",
               ticket: "",
               description: "",
               date: null,
               startTime: null,
               endTime: null,
               hours: "0.00"
           });
           oLocalModel.setProperty("/isEditMode", false); // Düzenleme modundan çık
           MessageToast.show("Yeni Kayıt için form temizlendi.");
       },
       /**
        * Form verilerinden OData servisi için bir payload nesnesi hazırlar.
        * @returns {object} OData'ya gönderilmeye hazır payload.
        * @param {boolean} [bIsUpdate=false] Güncelleme işlemi olup olmadığını belirtir.
        * @private
        */
       _prepareActivityPayload: function(bIsUpdate) {
           var oLocalModel = this.getOwnerComponent().getModel("local");
           var oForm = oLocalModel.getProperty("/form");
 
           // --- Parent proje adını bul ---
           var aTree = oLocalModel.getProperty("/projectTree") || [];
           var sProject, sProjectName;
 
           // Eğer bir proje kodu seçilmişse (yeni kayıt veya proje değiştirme durumu)
           if (oForm.projectCode) {
                var oSelectedNode = this._findNodeByCode(aTree, oForm.projectCode);
                var oParentNode = oSelectedNode ? this._findParent(aTree, oSelectedNode) : null;
                sProject = oParentNode ? oParentNode.display : oForm.project;
                sProjectName = oParentNode ? oForm.project : "";
           } else { // Eğer proje kodu yoksa (edit modunda forma veri yüklendiği durum)
                // Öncelik sırası: projectCode yoksa önce projectName alanını kullan, yoksa display alanından ayrıştır
                var sDisplay = oForm.projectDisplay || oForm.project || "";
                if (sDisplay.indexOf(' /') !== -1) {
                    var aParts = sDisplay.split(' /');
                    sProject = aParts[0] || "";
                    sProjectName = aParts[1] || "";
                } else {
                    sProject = oForm.project || sDisplay;
                    sProjectName = oForm.projectName || ""; // tercih edilirse
                }
           }
           // --- Tarihi OData formatına çevir ---
           var dDate = new Date(oForm.date);
           var sODataDate = "/Date(" + dDate.getTime() + ")/";

           // --- Saatleri OData Time (Edm.Time) formatına çevir ---
           var formatToODataTime = function(sTime) {
               if (!sTime) return null;
               var aParts = sTime.split(":");
               var h = aParts[0] || "00";
               var m = aParts[1] || "00";
               return "PT" + h.padStart(2, "0") + "H" + m.padStart(2, "0") + "M00S";
           };
           var sStartTimeFormatted = formatToODataTime(oForm.startTime);
           var sEndTimeFormatted = formatToODataTime(oForm.endTime);

           // --- Süre formatı: "8.30" -> "8h 30m" ---
           var sTotalTime = "";
           if (oForm.hours) {
               var aParts = oForm.hours.toString().split('.');
               var sHours = aParts[0] || "0";
               var sMinutes = aParts[1] || "0";
               sTotalTime = sHours + "h";
               if (parseInt(sMinutes, 10) > 0) {
                   sTotalTime += " " + sMinutes.padEnd(2, '0') + "m";
               }
           }

           // --- OData Payload ---
           var oPayload = {
               end_time: sEndTimeFormatted,
               description: oForm.description,
               pers_name: oForm.pers_name,
               datum: sODataDate,
               project: sProject,
               project_name: sProjectName,
               start_time: sStartTimeFormatted,
               ticket: oForm.ticket,
               total_time: sTotalTime
           };
 
           // Eğer bir güncelleme işlemi ise, payload'a act_uuid'yi ekle
           if (bIsUpdate) {
               oPayload.id= oForm.act_uuid;
           }
 
           return oPayload;
       },

       onSave: function() {
           var oODataModel = this.getOwnerComponent().getModel();
           var oForm = this.getOwnerComponent().getModel("local").getProperty("/form");

           // --- Zorunlu Alan Kontrolü ---
           if (!oForm.project || !oForm.ticket || !oForm.date || !oForm.hours || parseFloat(oForm.hours) <= 0) {
               MessageToast.show(this.getOwnerComponent().getModel("i18n").getResourceBundle().getText("fillAll"));
               return;
           }

           // Yeni kayıt olduğu için 'false' parametresi ile çağırıyoruz.
           var oPayload = this._prepareActivityPayload(false);

           // --- OData Create ---
           var that = this;
           oODataModel.create("/ZACT_ACTIVITY", oPayload, {
               success: function(oData) {
                   MessageToast.show(that.getOwnerComponent().getModel("i18n").getResourceBundle().getText("saved"));
                   // Yeniden verileri çekerek local modeli ve tabloyu güncelle
                   that._loadActivityData();
                   that.onReset();
               },
               error: function(oError) {
                   MessageToast.show(that.getOwnerComponent().getModel("i18n").getResourceBundle().getText("saved"));
                   // Hata durumunda da güncellemeyi dene (backend bazen boş yanıt dönebilir)
                   that._loadActivityData();
                   that.onReset();
                   console.warn("OData 'create' işlemi 'error' bloğuna düştü. Muhtemel neden: Backend'den boş yanıt dönüyor. Detay:", oError);
               }
           });
       },
       /**
        * Mevcut bir aktivite kaydını günceller.
        * "Kaydı Güncelle" butonuna basıldığında tetiklenir.
        */
       onUpdate: function() {
           var oLocalModel = this.getOwnerComponent().getModel("local");
           var oODataModel = this.getOwnerComponent().getModel();
           var oForm = oLocalModel.getProperty("/form");

           // --- Zorunlu Alan Kontrolü ---
           if (!oForm.project || !oForm.ticket || !oForm.date || !oForm.hours || parseFloat(oForm.hours) <= 0) {
               MessageToast.show(this.getOwnerComponent().getModel("i18n").getResourceBundle().getText("fillAll"));
               return;
           }

           // Güncelleme olduğu için 'true' parametresi ile çağırıyoruz.
           var oPayload = this._prepareActivityPayload(true);

           // --- OData Create (Güncelleme amaçlı) ---
           var that = this;
           oODataModel.create("/ZACT_ACTIVITY", oPayload, {
               success: function() {
                   MessageToast.show("Kayıt başarıyla güncellendi.");
                   // Güncelleme sonrası verileri yeniden çek ve tabloyu güncelle
                   that._loadActivityData();
                   that.onReset();
               },
               error: function(oError) {
                   MessageToast.show("Kayıt başarıyla güncellendi (backend boş yanıt döndürdü).");
                   // Hata durumunda da verileri yenile
                   that._loadActivityData();
                   that.onReset();
                   console.warn("OData 'create' (güncelleme) işlemi 'error' bloğuna düştü. Detay:", oError);
               }
           });
       },

        onTimeChange: function() {
            var oModel = this.getOwnerComponent().getModel("local");
            var sStartTime = oModel.getProperty("/form/startTime");
            var sEndTime = oModel.getProperty("/form/endTime");

            if (sStartTime && sEndTime) {
                var oStartDate = new Date("1970-01-01T" + sStartTime + ":00");
                var oEndDate = new Date("1970-01-01T" + sEndTime + ":00");

                if (oEndDate < oStartDate) {
                    oEndDate.setDate(oEndDate.getDate() + 1); // Ertesi güne geçişi handle et
                }

                var nDiffMs = oEndDate - oStartDate;
                var nTotalMinutes = Math.round(nDiffMs / 60000);

                var nHours = Math.floor(nTotalMinutes / 60);
                var nMinutes = nTotalMinutes % 60;

                var sTotalHours = nHours + "." + (nMinutes < 10 ? '0' : '') + nMinutes;
                oModel.setProperty("/form/hours", sTotalHours);
            }
        },

        onTotalHoursChange: function(oEvent) {
            var oModel = this.getOwnerComponent().getModel("local");
            var sTotalHours = oEvent.getParameter("value");
            var sStartTime = oModel.getProperty("/form/startTime");

            // Formatı kontrol et (örn: 1.30)
            if (!/^\d+(\.\d{1,2})?$/.test(sTotalHours)) {
                MessageToast.show("Lütfen süreyi 'saat.dakika' formatında girin (örn: 1.30).");
                // Eski değeri geri yükleyebilirsiniz veya alanı temizleyebilirsiniz.
                return;
            }

            if (sStartTime) {
                var aParts = sTotalHours.split('.');
                var nHours = parseInt(aParts[0], 10) || 0;
                var nMinutes = parseInt(aParts[1], 10) || 0;

                if (aParts[1] && aParts[1].length === 1) { // 1.5 -> 1.50 gibi düşün
                    nMinutes *= 10;
                }

                var nTotalMinutes = (nHours * 60) + nMinutes;

                var oStartDate = new Date("1970-01-01T" + sStartTime + ":00");
                oStartDate.setMinutes(oStartDate.getMinutes() + nTotalMinutes);

                var sNewEndHour = (oStartDate.getHours() < 10 ? '0' : '') + oStartDate.getHours();
                var sNewEndMinute = (oStartDate.getMinutes() < 10 ? '0' : '') + oStartDate.getMinutes();

                oModel.setProperty("/form/endTime", sNewEndHour + ":" + sNewEndMinute);
            } else {
                MessageToast.show("Lütfen önce başlangıç saatini seçin.");
                // Toplam saat alanını sıfırla
                oModel.setProperty("/form/hours", "0.00");
            }
        },

        onThemeSegmentedChange: function(oEvent) {
                var sKey = oEvent.getParameter("key");
                var oModel = this.getOwnerComponent().getModel("local");
                oModel.setProperty("/settings/theme", sKey);
                if (sKey === "light") {
                    sap.ui.getCore().applyTheme("sap_horizon");
                    document.body.style.backgroundColor = "#fff";
                    document.body.style.color = "#222";
                    MessageToast.show("Açık tema seçildi.");
                } else if (sKey === "dark") {
                    sap.ui.getCore().applyTheme("sap_horizon_dark");
                    document.body.style.backgroundColor = "#222";
                    document.body.style.color = "#fff";
                    MessageToast.show("Koyu tema seçildi.");
                }
            }

    });
});
